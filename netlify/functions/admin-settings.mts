import type { Config, Context } from "@netlify/functions";
import { requireAdmin, audit, clientIp, NO_STORE } from "./_shared/admin-auth.mts";
import { selectWhere, update, insert } from "./_shared/supabase.mts";
import { sanitiseText, sanitiseLinkUrl } from "./_shared/sanitise.mts";
import { purgeTags, TAG_PRESS } from "./_shared/purge.mts";

/**
 * GET  /api/admin/settings?key=media_contact   read
 * PUT  /api/admin/settings?key=media_contact   replace
 *
 * Only the keys named here can be read or written. The settings table is
 * a key/value store, so without an allowlist a typo'd key would quietly
 * create a row nothing ever reads — and a hostile one could create many.
 */

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: NO_STORE });

const KEYS = new Set(["media_contact"]);

/** Shape the media-contact block. Unknown fields are discarded. */
function cleanMediaContact(v: any) {
  return {
    intro: sanitiseText(v?.intro ?? "", 300),
    name: sanitiseText(v?.name ?? "", 120),
    role: sanitiseText(v?.role ?? "", 120),
    email: sanitiseText(v?.email ?? "", 200),
    phone: sanitiseText(v?.phone ?? "", 60),
    website: sanitiseText(v?.website ?? "", 200),
    url: sanitiseLinkUrl(v?.url ?? "") ?? "",
  };
}

export default async (req: Request, _ctx: Context) => {
  const admin = await requireAdmin(req);
  if (!admin) return json(401, { error: "Not signed in" });

  const key = new URL(req.url).searchParams.get("key") ?? "";
  if (!KEYS.has(key)) return json(400, { error: "Unknown setting" });

  try {
    if (req.method === "GET") {
      const rows = await selectWhere<{ value: unknown }>(
        "cms_settings",
        `key=eq.${encodeURIComponent(key)}`,
        "value"
      );
      return json(200, { value: rows[0]?.value ?? null });
    }

    if (req.method === "PUT") {
      let body: any;
      try {
        body = await req.json();
      } catch {
        return json(400, { error: "Invalid request" });
      }

      const value = cleanMediaContact(body?.value);
      const before = (
        await selectWhere("cms_settings", `key=eq.${encodeURIComponent(key)}`, "*")
      )[0];

      const row = { value, updated_at: new Date().toISOString(), updated_by: admin.email };
      const after = before
        ? await update("cms_settings", { key }, row)
        : await insert("cms_settings", { key, ...row });

      await audit({
        actor: admin.email, action: "update", entityType: "setting",
        entityId: key, before, after, ip: clientIp(req),
      });
      // The media-contact block sits at the foot of every press article,
      // so one edit invalidates all of them — hence the broad tag.
      await purgeTags([TAG_PRESS]);
      return json(200, { value: (after as any).value });
    }

    return json(405, { error: "Method not allowed" });
  } catch (err: any) {
    console.error("admin-settings failed:", err?.message ?? err);
    return json(502, { error: "Could not save. Please try again." });
  }
};

export const config: Config = {
  path: "/api/admin/settings",
};
