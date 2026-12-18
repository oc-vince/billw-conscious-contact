import type { Config, Context } from "@netlify/functions";
import {
  verifyTurnstile,
  isRateLimited,
  recordAttempt,
  findAdmin,
  createLoginToken,
  clientIp,
  audit,
  NO_STORE,
} from "./_shared/admin-auth.mts";
import { sendAdminLoginLink } from "./_shared/admin-email.mts";

/**
 * POST /api/admin/login-request   { email, turnstileToken }
 *
 * ─── THE ONE RULE ───────────────────────────────────────────────────
 * This endpoint returns the SAME response no matter what happens:
 * allowed, not allowed, rate limited, or a database error. Anything
 * else turns it into an oracle that tells an attacker which addresses
 * can reach the dashboard — and with magic-link auth, knowing the
 * address is most of the attack.
 *
 * The only exception is a failed Turnstile check, which is a 400. That
 * leaks nothing about accounts: it just means "you aren't a browser
 * that solved the challenge".
 */

const SAME_ANSWER = {
  ok: true,
  message: "If that address can access the dashboard, a sign-in link is on its way.",
};

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: NO_STORE });

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export default async (req: Request, _ctx: Context) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const ip = clientIp(req);

  let payload: any;
  try {
    payload = await req.json();
  } catch {
    return json(400, { error: "Invalid request" });
  }

  const email = String(payload?.email ?? "").trim().toLowerCase().slice(0, 254);
  const turnstileToken = String(payload?.turnstileToken ?? "");

  // ── 1. Turnstile, before anything touches the database ──
  const human = await verifyTurnstile(turnstileToken, ip);
  if (!human) {
    await recordAttempt(email || null, ip, false);
    return json(400, {
      error: "Please complete the verification and try again.",
      code: "TURNSTILE_FAILED",
    });
  }

  // From here on every path returns SAME_ANSWER.
  if (!EMAIL_RE.test(email)) {
    await recordAttempt(null, ip, false);
    return json(200, SAME_ANSWER);
  }

  try {
    if (await isRateLimited(email, ip)) {
      await recordAttempt(email, ip, false);
      await audit({ action: "login_rate_limited", entityType: "admin", entityId: email, ip });
      return json(200, SAME_ANSWER);
    }

    await recordAttempt(email, ip, false);

    const admin = await findAdmin(email);
    if (!admin) {
      // Not on the allowlist. Say nothing, send nothing.
      await audit({ action: "login_denied", entityType: "admin", entityId: email, ip });
      return json(200, SAME_ANSWER);
    }

    const token = await createLoginToken(email, ip);
    const origin = new URL(req.url).origin;
    const link = `${origin}/api/admin/login?t=${encodeURIComponent(token)}`;

    await sendAdminLoginLink(email, link, ip);
    await audit({ actor: email, action: "login_link_sent", entityType: "admin", entityId: email, ip });

    return json(200, SAME_ANSWER);
  } catch (err: any) {
    // Even a failure looks identical from outside.
    console.error("login-request failed:", err?.message ?? err);
    return json(200, SAME_ANSWER);
  }
};

export const config: Config = {
  path: "/api/admin/login-request",
};
