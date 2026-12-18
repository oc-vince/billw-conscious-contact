import type { Config, Context } from "@netlify/functions";
import {
  consumeLoginToken,
  findAdmin,
  createSession,
  sessionCookie,
  clientIp,
  recordAttempt,
  audit,
} from "./_shared/admin-auth.mts";

/**
 * /api/admin/login?t=<token>
 *
 * ─── WHY THERE IS A BUTTON ──────────────────────────────────────────
 * Mail providers and corporate security tools fetch the links inside a
 * message to scan them. A single-use token consumed by a scanner leaves
 * the real person with a dead link and no way in — the classic failure
 * of magic-link auth.
 *
 * So GET renders a small page and consumes nothing. Only the POST from
 * that page exchanges the token for a session. Scanners issue GETs;
 * people click buttons.
 */

const page = (body: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Sign in — Bill W. Conscious Contact</title>
<style>
  body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center;
         background:#141414; color:#f5f0e6; font-family:Inter,system-ui,sans-serif; padding:24px; }
  .card { max-width:420px; width:100%; text-align:center;
          border:1px solid rgba(201,168,76,.25); background:#0e0e0e; padding:40px 32px; }
  h1 { font-family:Georgia,serif; font-size:21px; font-weight:400; color:#c9a84c; margin:0 0 12px; }
  p { font-size:14px; line-height:1.7; color:rgba(245,240,230,.7); margin:0 0 24px; }
  button { font:inherit; font-size:12px; letter-spacing:.18em; text-transform:uppercase;
           padding:14px 34px; border:none; cursor:pointer; color:#0a0a0a;
           background:linear-gradient(135deg,#a07c2a,#c9a84c 50%,#e8d48b); }
  button:hover { opacity:.9 }
  .muted { font-size:12px; color:rgba(245,240,230,.45); margin:22px 0 0; }
</style></head><body><div class="card">${body}</div></body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
  );

/**
 * A FUNCTION, not a constant. A Response body can only be read once, so
 * a module-level Response works for the first request a warm container
 * handles and then throws for every one after it — which showed up as a
 * 502 on the second rejected link rather than this page.
 */
const dead = () =>
  page(
    `<h1>This link has expired</h1>
     <p>Sign-in links work once and last 15 minutes. Request a fresh one and it will arrive in a moment.</p>
     <form method="GET" action="/bwcc-admin"><button type="submit">Back to sign in</button></form>`,
    400
  );

export default async (req: Request, _ctx: Context) => {
  const url = new URL(req.url);
  const ip = clientIp(req);

  // ── GET: confirmation page. Consumes nothing. ──
  if (req.method === "GET") {
    const t = url.searchParams.get("t") ?? "";
    if (!t) return dead();
    return page(
      `<h1>Sign in to the dashboard</h1>
       <p>Confirm it&rsquo;s you to finish signing in.</p>
       <form method="POST" action="/api/admin/login">
         <input type="hidden" name="t" value="${t.replace(/"/g, "&quot;")}">
         <button type="submit">Continue</button>
       </form>
       <p class="muted">This link works once and expires 15 minutes after it was sent.</p>`
    );
  }

  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  // ── POST: exchange the token for a session ──
  try {
    const form = await req.formData();
    const token = String(form.get("t") ?? "");

    const email = await consumeLoginToken(token);
    if (!email) {
      await recordAttempt(null, ip, false);
      await audit({ action: "login_token_rejected", entityType: "admin", ip });
      return dead();
    }

    // Re-check the allowlist: access may have been removed in the
    // fifteen minutes since the link was sent.
    const admin = await findAdmin(email);
    if (!admin) {
      await recordAttempt(email, ip, false);
      await audit({ action: "login_revoked_user", entityType: "admin", entityId: email, ip });
      return dead();
    }

    const { token: session, maxAgeSec } = await createSession(
      email,
      ip,
      req.headers.get("user-agent") ?? ""
    );

    await recordAttempt(email, ip, true);
    await audit({ actor: email, action: "login_success", entityType: "admin", entityId: email, ip });

    return new Response(null, {
      status: 303,
      headers: {
        Location: "/bwcc-admin",
        "Set-Cookie": sessionCookie(session, maxAgeSec),
        "Cache-Control": "no-store",
      },
    });
  } catch (err: any) {
    console.error("login failed:", err?.message ?? err);
    return dead();
  }
};

export const config: Config = {
  path: "/api/admin/login",
};
