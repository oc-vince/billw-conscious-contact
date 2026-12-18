import type { Config, Context } from "@netlify/functions";
import { requireAdmin, audit, clientIp, NO_STORE } from "./_shared/admin-auth.mts";
import { insert, update, selectWhere, remove } from "./_shared/supabase.mts";
import { sanitiseHtml, sanitiseText, sanitiseLinkUrl, sanitiseArticleHtml, slugify } from "./_shared/sanitise.mts";
import { purgeTags, pressArticleTag, TAG_PRESS_INDEX, TAG_PODCASTS } from "./_shared/purge.mts";

/**
 * POST /api/admin/entry        create
 * PATCH /api/admin/entry?id=   update  (also trash / restore)
 * DELETE /api/admin/entry?id=  permanently delete — owners only
 *
 * Every field that reaches the database goes through the sanitiser
 * first. Nothing the browser sends is stored as given.
 */

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: NO_STORE });

const EPISODE_KINDS = new Set(["interview", "talk"]);

/**
 * Which cached pages a change affects.
 *
 * Both slugs are purged on a rename: the article has moved, so the old
 * URL's cached copy has to go too or it keeps serving the article from
 * its former address.
 */
function tagsFor(kind: Kind, before?: any, after?: any): string[] {
  if (kind !== "press") return [TAG_PODCASTS];
  return [
    TAG_PRESS_INDEX,
    before?.slug ? pressArticleTag(before.slug) : "",
    after?.slug ? pressArticleTag(after.slug) : "",
  ].filter(Boolean);
}
const STATUSES = new Set(["draft", "published"]);
const MAX_LINKS = 8;

type Kind = "interview" | "talk" | "press";

function tableFor(kind: Kind) {
  return kind === "press" ? "cms_press" : "cms_episodes";
}

/** Clean the episode buttons. Anything unusable is dropped silently. */
function cleanLinks(raw: unknown): Array<{ label: string; url: string }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ label: string; url: string }> = [];
  for (const item of raw.slice(0, MAX_LINKS)) {
    const label = sanitiseText((item as any)?.label ?? "", 60);
    const url = sanitiseLinkUrl((item as any)?.url ?? "");
    if (!label || !url) continue;
    out.push({ label, url });
  }
  return out;
}

/** A slug nobody else is using. Appends -2, -3 … if needed. */
async function uniqueSlug(desired: string, ignoreId?: string): Promise<string> {
  const base = desired || "post";
  for (let n = 1; n < 50; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`;
    const rows = await selectWhere<{ id: string }>(
      "cms_press",
      `slug=eq.${encodeURIComponent(candidate)}&deleted_at=is.null`,
      "id"
    );
    if (!rows.length || (ignoreId && rows.length === 1 && rows[0].id === ignoreId)) {
      return candidate;
    }
  }
  return `${base}-${Date.now()}`;
}

/** Build the row from a payload, for either kind. */
async function buildRow(kind: Kind, body: any, actor: string, existingId?: string) {
  if (kind === "press") {
    const title = sanitiseText(body?.title ?? "", 300) || "Untitled";
    const desired = sanitiseText(body?.slug ?? "", 100) || slugify(title);

    // The dashboard panel edits the metadata around an article and never
    // sends the body. Writing `body_html: ""` on those saves would empty
    // the article every time someone changed a publish date, so an
    // absent key means "leave it alone" — distinct from an empty string,
    // which means "the editor really did clear it".
    const bodyGiven = body != null && Object.prototype.hasOwnProperty.call(body, "body_html");

    const status = STATUSES.has(body?.status) ? body.status : "draft";

    // Publishing stamps the date when none was chosen.
    //
    // Without this an article published with the date field left empty
    // sorts below every dated one on /press — so a brand-new release
    // lands at the bottom of the list, undated, looking like nothing
    // happened. A draft keeps its empty date; only publishing stamps.
    let publishAt = body?.publish_at ? new Date(body.publish_at).toISOString() : null;
    if (status === "published" && !publishAt) publishAt = new Date().toISOString();

    return {
      ...(bodyGiven ? { body_html: sanitiseArticleHtml(body.body_html ?? "") } : {}),
      title,
      slug: await uniqueSlug(slugify(desired), existingId),
      excerpt: sanitiseText(body?.excerpt ?? "", 500) || null,
      include_media_contact: body?.include_media_contact !== false,
      hero_path: sanitiseText(body?.hero_path ?? "", 300) || null,
      link_url: sanitiseLinkUrl(body?.link_url ?? "") || sanitiseText(body?.link_url ?? "", 300).replace(/[^\/\-a-zA-Z0-9_.]/g, "") || null,
      status,
      publish_at: publishAt,
      updated_by: actor,
    };
  }

  const isTalk = kind === "talk";
  return {
    collection: kind,
    // The database also enforces this, but failing here gives a clearer
    // message than a constraint violation.
    group_name: isTalk ? sanitiseText(body?.group_name ?? "", 120) || null : null,
    title: sanitiseText(body?.title ?? "", 300) || "Untitled",
    show_name: sanitiseText(body?.show_name ?? "", 200) || null,
    duration: sanitiseText(body?.duration ?? "", 60) || null,
    summary: sanitiseText(body?.summary ?? "", 1000) || null,
    links: cleanLinks(body?.links),
    sort_date: body?.sort_date ? String(body.sort_date).slice(0, 10) : null,
    status: STATUSES.has(body?.status) ? body.status : "draft",
    updated_by: actor,
  };
}

export default async (req: Request, _ctx: Context) => {
  const admin = await requireAdmin(req);
  if (!admin) return json(401, { error: "Not signed in" });

  const ip = clientIp(req);
  const url = new URL(req.url);
  const id = url.searchParams.get("id") ?? "";

  let body: any = {};
  if (req.method === "POST" || req.method === "PATCH") {
    try {
      body = await req.json();
    } catch {
      return json(400, { error: "Invalid request" });
    }
  }

  const kind: Kind = body?.kind ?? url.searchParams.get("kind") ?? "";
  const validKind = kind === "press" || EPISODE_KINDS.has(kind);

  try {
    // ── create ──────────────────────────────────────────────
    if (req.method === "POST") {
      if (!validKind) return json(400, { error: "Unknown kind" });
      const row = await buildRow(kind, body, admin.email);
      const created = await insert(tableFor(kind), row);
      await audit({
        actor: admin.email, action: "create", entityType: kind,
        entityId: created.id, after: created, ip,
      });
      await purgeTags(tagsFor(kind, null, created));
      return json(200, { entry: created });
    }

    // ── update / trash / restore ────────────────────────────
    if (req.method === "PATCH") {
      if (!id) return json(400, { error: "Missing id" });
      if (!validKind) return json(400, { error: "Unknown kind" });

      const table = tableFor(kind);
      const before = (await selectWhere(table, `id=eq.${encodeURIComponent(id)}`, "*"))[0];
      if (!before) return json(404, { error: "Not found" });

      let patch: Record<string, unknown>;
      let action: string;

      if (body?.action === "trash") {
        patch = { deleted_at: new Date().toISOString(), deleted_by: admin.email };
        action = "trash";
      } else if (body?.action === "restore") {
        patch = { deleted_at: null, deleted_by: null };
        action = "restore";
      } else {
        // The four original press articles are hand-built HTML pages with
        // one-off layouts. They are listed in the dashboard for reference
        // only — saving over them from the block editor would replace a
        // bespoke page with an empty one.
        if (kind === "press" && (before as any).is_legacy) {
          return json(409, {
            error: "This is one of the original press pages and is edited in the site files, not here.",
          });
        }
        patch = await buildRow(kind, body, admin.email, id);
        action = patch.status === "published" && before.status !== "published"
          ? "publish"
          : "update";
      }

      const after = await update(table, { id }, patch);
      await audit({
        actor: admin.email, action, entityType: kind,
        entityId: id, before, after, ip,
      });
      await purgeTags(tagsFor(kind, before, after));
      return json(200, { entry: after });
    }

    // ── permanent delete ────────────────────────────────────
    if (req.method === "DELETE") {
      if (!id) return json(400, { error: "Missing id" });
      if (!validKind) return json(400, { error: "Unknown kind" });

      // Irreversible, so it is owner-only. Everyone can trash; only an
      // owner can empty the bin.
      if (admin.role !== "owner") {
        return json(403, { error: "Only an owner can delete permanently." });
      }

      const table = tableFor(kind);
      const before = (await selectWhere(table, `id=eq.${encodeURIComponent(id)}`, "*"))[0];
      if (!before) return json(404, { error: "Not found" });

      // Only ever from the trash — never a one-click destroy from the list.
      if (!before.deleted_at) {
        return json(409, { error: "Move it to the trash first." });
      }

      await remove(table, { id });
      // `before` is kept in the audit row, so this is still recoverable
      // by hand even though the entry itself is gone.
      await audit({
        actor: admin.email, action: "delete_permanent", entityType: kind,
        entityId: id, before, ip,
      });
      await purgeTags(tagsFor(kind, before, null));
      return json(200, { deleted: true });
    }

    return json(405, { error: "Method not allowed" });
  } catch (err: any) {
    console.error("admin-entry failed:", err?.message ?? err);
    return json(502, { error: "Could not save. Please try again." });
  }
};

export const config: Config = {
  path: "/api/admin/entry",
};
