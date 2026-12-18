import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { insert, update, selectWhere, remove } from "./supabase.mts";

/**
 * Authentication for /bwcc-admin.
 *
 * Magic link, not a password: there is nothing for an editor to forget,
 * reuse, or have phished out of them, and nothing for us to store that
 * is worth stealing. The trade is that the inbox becomes the credential,
 * which is why the allowlist is enforced server-side and why links are
 * single use and short lived.
 *
 * Mirrors the order access-token design: generate random bytes, hand the
 * raw value to exactly one person, store only its SHA-256. A dump of
 * this database cannot be replayed into a session.
 */

export const SESSION_COOKIE = "bwcc_admin";
const LOGIN_TOKEN_TTL_MIN = 15;
const SESSION_TTL_DAYS = 7;

/** Rate limits, per rolling hour. */
const MAX_PER_EMAIL = 5;
const MAX_PER_IP = 20;

// ── tokens ────────────────────────────────────────────────────────────

/** 32 random bytes, URL-safe. Shown once, never stored in the clear. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Constant-time compare, so timing can't be used to probe a token. */
export function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a ?? "", "utf8");
  const y = Buffer.from(b ?? "", "utf8");
  if (x.length !== y.length) return false;
  return timingSafeEqual(x, y);
}

// ── request helpers ───────────────────────────────────────────────────

export function clientIp(req: Request): string {
  return (
    req.headers.get("x-nf-client-connection-ip") ||
    (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
    "unknown"
  );
}

export function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.get("cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) {
      return decodeURIComponent(part.slice(i + 1).trim());
    }
  }
  return null;
}

/**
 * SameSite=Strict, so the cookie is never sent on a cross-site request —
 * which removes CSRF as a class of problem rather than patching it with
 * tokens. httpOnly keeps it out of reach of any script on the page.
 */
export function sessionCookie(token: string, maxAgeSec: number): string {
  return [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "Secure",
    "SameSite=Strict",
    `Max-Age=${maxAgeSec}`,
  ].join("; ");
}

export function clearCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

// ── Turnstile ─────────────────────────────────────────────────────────

/**
 * Verify with Cloudflare before anything else happens. A missing secret
 * fails CLOSED: if the config is wrong we refuse logins rather than
 * quietly dropping the bot protection and carrying on.
 */
export async function verifyTurnstile(token: string, ip: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    console.error("TURNSTILE_SECRET_KEY is not set — refusing login");
    return false;
  }
  if (!token) return false;

  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip && ip !== "unknown") body.set("remoteip", ip);

    const res = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      { method: "POST", body }
    );
    const json: any = await res.json();
    if (!json?.success) {
      console.warn("Turnstile rejected:", json?.["error-codes"]);
    }
    return json?.success === true;
  } catch (err: any) {
    console.error("Turnstile check failed:", err?.message ?? err);
    return false;
  }
}

// ── rate limiting ─────────────────────────────────────────────────────

export async function recordAttempt(email: string | null, ip: string, ok: boolean) {
  try {
    await insert("cms_login_attempts", { email, ip, ok });
  } catch (err: any) {
    console.error("could not record login attempt:", err?.message ?? err);
  }
}

/** True when this email or IP has asked too often in the last hour. */
export async function isRateLimited(email: string, ip: string): Promise<boolean> {
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  try {
    const [byEmail, byIp] = await Promise.all([
      selectWhere(
        "cms_login_attempts",
        `created_at=gte.${encodeURIComponent(since)}&email=eq.${encodeURIComponent(email)}`,
        "id"
      ),
      selectWhere(
        "cms_login_attempts",
        `created_at=gte.${encodeURIComponent(since)}&ip=eq.${encodeURIComponent(ip)}`,
        "id"
      ),
    ]);
    return byEmail.length >= MAX_PER_EMAIL || byIp.length >= MAX_PER_IP;
  } catch (err: any) {
    // Fail closed: if we can't count attempts, don't hand out links.
    console.error("rate-limit check failed:", err?.message ?? err);
    return true;
  }
}

// ── allowlist ─────────────────────────────────────────────────────────

export type Admin = { email: string; username: string; role: string; is_active: boolean };

export async function findAdmin(email: string): Promise<Admin | null> {
  const rows = await selectWhere<Admin>(
    "cms_admins",
    `email=eq.${encodeURIComponent(email)}&is_active=is.true`,
    "email,username,role,is_active"
  );
  return rows[0] ?? null;
}

// ── login tokens ──────────────────────────────────────────────────────

export async function createLoginToken(email: string, ip: string): Promise<string> {
  const token = newToken();
  await insert("cms_login_tokens", {
    token_hash: hash(token),
    email,
    ip,
    expires_at: new Date(Date.now() + LOGIN_TOKEN_TTL_MIN * 60_000).toISOString(),
  });
  return token;
}

/**
 * Exchange a link for an email address. Single use: the row is marked
 * used before a session exists, so a replayed link is dead even if the
 * first use failed halfway through.
 */
export async function consumeLoginToken(token: string): Promise<string | null> {
  if (!token || token.length < 20 || token.length > 200) return null;

  const h = hash(token);
  const rows = await selectWhere<{
    token_hash: string;
    email: string;
    expires_at: string;
    used_at: string | null;
  }>("cms_login_tokens", `token_hash=eq.${encodeURIComponent(h)}`, "*");

  const row = rows[0];
  if (!row) return null;
  if (row.used_at) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null;

  await update("cms_login_tokens", { token_hash: h }, { used_at: new Date().toISOString() });
  return row.email;
}

// ── sessions ──────────────────────────────────────────────────────────

export async function createSession(
  email: string,
  ip: string,
  userAgent: string
): Promise<{ token: string; maxAgeSec: number }> {
  const token = newToken();
  const maxAgeSec = SESSION_TTL_DAYS * 24 * 60 * 60;
  await insert("cms_sessions", {
    token_hash: hash(token),
    email,
    ip,
    user_agent: (userAgent || "").slice(0, 300),
    expires_at: new Date(Date.now() + maxAgeSec * 1000).toISOString(),
  });
  await update("cms_admins", { email }, { last_login_at: new Date().toISOString() });
  return { token, maxAgeSec };
}

/**
 * The gate every admin endpoint sits behind. Returns the signed-in
 * admin, or null. Re-reads the allowlist on every request, so removing
 * someone takes effect immediately rather than when their cookie lapses.
 */
export async function requireAdmin(req: Request): Promise<Admin | null> {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return null;

  const h = hash(token);
  const rows = await selectWhere<{
    email: string;
    expires_at: string;
    revoked_at: string | null;
  }>("cms_sessions", `token_hash=eq.${encodeURIComponent(h)}`, "*");

  const s = rows[0];
  if (!s) return null;
  if (s.revoked_at) return null;
  if (new Date(s.expires_at).getTime() < Date.now()) return null;

  const admin = await findAdmin(s.email);
  if (!admin) return null;

  // best effort; a failure here must not log anyone out
  update("cms_sessions", { token_hash: h }, { last_seen_at: new Date().toISOString() })
    .catch(() => {});

  return admin;
}

export async function revokeSession(req: Request): Promise<void> {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return;
  try {
    await remove("cms_sessions", { token_hash: hash(token) });
  } catch (err: any) {
    console.error("could not revoke session:", err?.message ?? err);
  }
}

// ── audit ─────────────────────────────────────────────────────────────

export async function audit(entry: {
  actor?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string;
}) {
  try {
    await insert("cms_audit", {
      actor: entry.actor ?? null,
      action: entry.action,
      entity_type: entry.entityType,
      entity_id: entry.entityId ?? null,
      before: entry.before ?? null,
      after: entry.after ?? null,
      ip: entry.ip ?? null,
    });
  } catch (err: any) {
    console.error("audit write failed:", err?.message ?? err);
  }
}

// ── shared response headers ───────────────────────────────────────────

export const NO_STORE = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
