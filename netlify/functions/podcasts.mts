import type { Config, Context } from "@netlify/functions";
import { selectWhere } from "./_shared/supabase.mts";
import { renderPodcasts, type EpisodeRow } from "./_shared/render-podcasts.mts";
import { TAG_PODCASTS } from "./_shared/purge.mts";

/**
 * GET /podcasts — the podcasts page, built from the database.
 *
 * Replaces podcasts.html, which stays on disk as the fallback. If
 * Supabase is unreachable the hand-built page is served instead of an
 * error: a visitor gets a slightly out-of-date list rather than a dead
 * link from someone's show notes.
 */

async function fallback(req: Request): Promise<Response | null> {
  try {
    // podcasts.html, not /podcasts — the clean URL would come straight
    // back to this function.
    const res = await fetch(new URL("/podcasts.html", req.url).toString(), {
      headers: { "User-Agent": "bwcc-podcasts-fallback" },
    });
    if (!res.ok) return null;
    const html = await res.text();
    if (!/pod-wrap/.test(html)) return null;
    return new Response(html, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  } catch {
    return null;
  }
}

export default async (req: Request, _ctx: Context) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405 });
  }

  try {
    const rows = await selectWhere<EpisodeRow>(
      "cms_episodes",
      `status=eq.published&deleted_at=is.null` +
        `&order=sort_date.desc.nullslast,created_at.desc`,
      "collection,group_name,title,show_name,duration,summary,links,sort_date"
    );

    return new Response(renderPodcasts(rows), {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "public, max-age=0, must-revalidate",
        "Netlify-Cache-Tag": TAG_PODCASTS,
        "Netlify-CDN-Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
      },
    });
  } catch (err: any) {
    console.error("podcasts failed:", err?.message ?? err);
    const stat = await fallback(req);
    if (stat) return stat;
    return new Response("The podcasts page is temporarily unavailable.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
};

export const config: Config = {
  path: "/podcasts",
};
