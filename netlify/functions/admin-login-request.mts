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
 * ─── WHAT THIS TELLS THE OUTSIDE WORLD ──────────────────────────────
 * An address that isn't on the allowlist is refused immediately, so an
 * authorised user who mistypes finds out at once instead of waiting for
 * an email that was never going to arrive.
 *
 * But the refusal is deliberately VAGUE. "Sign-in failed" is returned
 * whether the address is unknown, or known and something else went
 * wrong — it never confirms that an address can reach the dashboard.
 * Fast feedback for the two people who belong here; no address oracle
 * for anyone else.
 *
 * The rate limit is still checked BEFORE the allowlist, so a refusal
 * costs an attempt: five an hour per address, twenty per IP. Even the
 * timing can't be swept.
 */

const SENT = {
  ok: true,
  message: "A sign-in link is on its way. Check your inbox.",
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

  if (!EMAIL_RE.test(email)) {
    await recordAttempt(null, ip, false);
    return json(400, { error: "That doesn't look like an email address.", code: "BAD_EMAIL" });
  }

  try {
    // The rate limit is checked BEFORE the allowlist, so a refusal costs
    // an attempt. Without that, the refusal below would be a free
    // address-testing oracle.
    if (await isRateLimited(email, ip)) {
      await recordAttempt(email, ip, false);
      await audit({ action: "login_rate_limited", entityType: "admin", entityId: email, ip });
      return json(429, {
        error: "Too many sign-in attempts. Please try again in an hour.",
        code: "RATE_LIMITED",
      });
    }

    await recordAttempt(email, ip, false);

    const admin = await findAdmin(email);
    if (!admin) {
      // The audit row records exactly which address was refused; the
      // response does not.
      await audit({ action: "login_denied", entityType: "admin", entityId: email, ip });
      return json(403, {
        error: "Sign-in failed. Check the address and try again.",
        code: "SIGNIN_FAILED",
      });
    }

    const token = await createLoginToken(email, ip);
    const origin = new URL(req.url).origin;
    const link = `${origin}/api/admin/login?t=${encodeURIComponent(token)}`;

    await sendAdminLoginLink(email, link, ip);
    await audit({ actor: email, action: "login_link_sent", entityType: "admin", entityId: email, ip });

    return json(200, SENT);
  } catch (err: any) {
    // A server-side failure says so plainly rather than claiming an email
    // was sent — otherwise an authorised user waits for a link that was
    // never going to arrive.
    // Same wording as a refused address: a failure that happens only for
    // known addresses would otherwise be the oracle the refusal avoids.
    console.error("login-request failed:", err?.message ?? err);
    return json(502, {
      error: "Sign-in failed. Check the address and try again.",
      code: "SIGNIN_FAILED",
    });
  }
};

export const config: Config = {
  path: "/api/admin/login-request",
};
