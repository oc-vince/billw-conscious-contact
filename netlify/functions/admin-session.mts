import type { Config, Context } from "@netlify/functions";
import {
  requireAdmin,
  revokeSession,
  clearCookie,
  clientIp,
  audit,
  NO_STORE,
} from "./_shared/admin-auth.mts";

/**
 * GET  /api/admin/session  — who am I? The dashboard asks on load.
 * POST /api/admin/session  — sign out. POST, never GET, so a prefetch
 *                            or an <img> on some other page can't log
 *                            the editor out.
 */

const json = (status: number, body: Record<string, unknown>, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...NO_STORE, ...extra } });

export default async (req: Request, _ctx: Context) => {
  if (req.method === "GET") {
    const admin = await requireAdmin(req);
    if (!admin) return json(401, { signedIn: false });
    return json(200, {
      signedIn: true,
      username: admin.username,
      email: admin.email,
      role: admin.role,
    });
  }

  if (req.method === "POST") {
    const admin = await requireAdmin(req);
    await revokeSession(req);
    if (admin) {
      await audit({
        actor: admin.email,
        action: "logout",
        entityType: "admin",
        entityId: admin.email,
        ip: clientIp(req),
      });
    }
    return json(200, { signedIn: false }, { "Set-Cookie": clearCookie() });
  }

  return json(405, { error: "Method not allowed" });
};

export const config: Config = {
  path: "/api/admin/session",
};
