import type { Config, Context } from "@netlify/functions";
import { requireAdmin, NO_STORE } from "./_shared/admin-auth.mts";
import { selectWhere } from "./_shared/supabase.mts";

/**
 * GET /api/admin/entries?kind=interview|talk|post
 *
 * Read-only for now; writes arrive in Phase 4.
 *
 * The session is checked here, server-side, on every request. The
 * dashboard also checks on load, but that is only to decide what to
 * draw — it is not a security boundary. Anyone can skip the page and
 * call this directly, so this is where access is actually decided.
 */

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: NO_STORE });

const KINDS = new Set(["interview", "talk", "post"]);

export default async (req: Request, _ctx: Context) => {
  if (req.method !== "GET") return json(405, { error: "Method not allowed" });

  const admin = await requireAdmin(req);
  if (!admin) return json(401, { error: "Not signed in" });

  const kind = new URL(req.url).searchParams.get("kind") ?? "interview";
  if (!KINDS.has(kind)) return json(400, { error: "Unknown kind" });

  try {
    if (kind === "post") {
      const rows = await selectWhere(
        "cms_posts",
        "order=publish_at.desc.nullslast,created_at.desc",
        "id,slug,title,excerpt,status,publish_at,updated_at,updated_by"
      );
      return json(200, { kind, entries: rows });
    }

    const rows = await selectWhere(
      "cms_episodes",
      `collection=eq.${encodeURIComponent(kind)}&order=sort_date.desc.nullslast,created_at.desc`,
      "id,collection,group_name,title,show_name,duration,summary,links,sort_date,status,updated_at,updated_by"
    );
    return json(200, { kind, entries: rows });
  } catch (err: any) {
    console.error("admin-entries failed:", err?.message ?? err);
    return json(502, { error: "Could not load entries" });
  }
};

export const config: Config = {
  path: "/api/admin/entries",
};
