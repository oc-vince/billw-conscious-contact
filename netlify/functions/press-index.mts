import type { Config, Context } from "@netlify/functions";
import { selectWhere } from "./_shared/supabase.mts";
import { renderPressIndex, type PressListRow } from "./_shared/render-press.mts";
import { TAG_PRESS, TAG_PRESS_INDEX } from "./_shared/purge.mts";

/**
 * GET /press — the press index, built from the database.
 *
 * ─── THE FALLBACK MATTERS MORE THAN THE PAGE ────────────────────────
 * This replaces press.html, which is still on disk. If the database is
 * unreachable, this function serves that file instead of an error.
 *
 * The result: a Supabase outage makes the press list go stale, not
 * disappear. For a page that journalists are sent to, stale beats gone.
 * The fallback is one deploy behind whatever is in the database, which
 * is exactly what a cache would give us anyway.
 */

async function fallback(req: Request): Promise<Response | null> {
  try {
    // press.html, not /press — asking for the clean URL would come
    // straight back to this function.
    const res = await fetch(new URL("/press.html", req.url).toString(), {
      headers: { "User-Agent": "bwcc-press-fallback" },
    });
    if (!res.ok) return null;
    const html = await res.text();
    if (!/press-list/.test(html)) return null;
    return new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        // Short, because this is the degraded path: once the database
        // is back, the real list should return quickly.
        "Cache-Control": "no-store",
      },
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
    const rows = await selectWhere<PressListRow>(
      "cms_press",
      // Published, not in the trash, not scheduled for later.
      `status=eq.published&deleted_at=is.null` +
        `&or=(publish_at.is.null,publish_at.lte.${encodeURIComponent(new Date().toISOString())})` +
        `&order=publish_at.desc.nullslast,created_at.desc`,
      "slug,title,excerpt,hero_path,link_url,publish_at"
    );

    return new Response(renderPressIndex(rows), {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "public, max-age=0, must-revalidate",
        "Netlify-Cache-Tag": `${TAG_PRESS},${TAG_PRESS_INDEX}`,
        "Netlify-CDN-Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
      },
    });
  } catch (err: any) {
    console.error("press-index failed:", err?.message ?? err);
    const stat = await fallback(req);
    if (stat) return stat;
    return new Response("The press page is temporarily unavailable.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
};

export const config: Config = {
  path: "/press",
};
