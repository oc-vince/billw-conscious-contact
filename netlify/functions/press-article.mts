import type { Config, Context } from "@netlify/functions";
import { selectWhere } from "./_shared/supabase.mts";
import { TAG_PRESS, pressArticleTag } from "./_shared/purge.mts";
import {
  renderPressArticle, renderPressNotFound,
  type PressRow, type MediaContact,
} from "./_shared/render-press.mts";

/**
 * GET /press/:slug — the public article page.
 *
 * ─── THE LEGACY PAGES ──────────────────────────────────────────────
 * Four press articles are hand-built HTML files at
 * /press/<slug>/index.html, each with a one-off layout. They must keep
 * serving exactly as they do today.
 *
 * Rather than rely on Netlify's static-before-function precedence —
 * which would be an invisible dependency, and would break the day it
 * changed — this function handles those slugs explicitly: it fetches
 * the static file and returns it unchanged. If precedence means this
 * function is never reached for them, nothing is lost; if it is
 * reached, the right page is still served. Either way the reader gets
 * the hand-built page.
 *
 * The passthrough asks for /press/<slug>/index.html, which is three
 * path segments and so cannot match this function's own route. No loop.
 */

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/;

function notFound() {
  return new Response(renderPressNotFound(), {
    status: 404,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function passthrough(req: Request, slug: string): Promise<Response | null> {
  try {
    const target = new URL(`/press/${encodeURIComponent(slug)}/index.html`, req.url);
    const res = await fetch(target.toString(), { headers: { "User-Agent": "bwcc-press-passthrough" } });
    if (!res.ok) return null;
    const html = await res.text();
    // A missing file can come back as the site's own 404 page with a 200
    // on some setups; a press article always contains this marker.
    if (!/press-release/.test(html)) return null;
    return new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "public, max-age=0, must-revalidate",
        "Netlify-CDN-Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
      },
    });
  } catch {
    return null;
  }
}

export default async (req: Request, ctx: Context) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405 });
  }

  const slug = String((ctx.params as any)?.slug ?? "").toLowerCase();
  if (!SLUG_RE.test(slug)) return notFound();

  let row: (PressRow & { is_legacy?: boolean }) | undefined;
  try {
    const rows = await selectWhere<PressRow & { is_legacy: boolean }>(
      "cms_press",
      `slug=eq.${encodeURIComponent(slug)}&deleted_at=is.null`,
      "slug,title,excerpt,hero_path,body_html,include_media_contact,status,publish_at,updated_at,is_legacy"
    );
    row = rows[0];
  } catch (err: any) {
    // The database being unreachable must not take down a hand-built
    // page that doesn't need it.
    console.error("press-article lookup failed:", err?.message ?? err);
    const stat = await passthrough(req, slug);
    if (stat) return stat;
    return new Response(renderPressNotFound(), {
      status: 503,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  // Legacy, or not in the database at all — try the hand-built file.
  if (!row || row.is_legacy) {
    const stat = await passthrough(req, slug);
    if (stat) return stat;
    return notFound();
  }

  // Drafts and future-dated entries are not public. Previewing one is
  // what /api/admin/preview is for, behind a session.
  if (row.status !== "published") return notFound();
  if (row.publish_at && new Date(row.publish_at).getTime() > Date.now()) return notFound();

  let contact: MediaContact | null = null;
  if (row.include_media_contact) {
    try {
      const s = await selectWhere<{ value: MediaContact }>(
        "cms_settings", "key=eq.media_contact", "value"
      );
      contact = s[0]?.value ?? null;
    } catch {
      // The article is still worth serving without the contact block.
      contact = null;
    }
  }

  return new Response(renderPressArticle(row, contact), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=0, must-revalidate",
      // Saving purges these tags, so an edit is live at once. The hour
      // is the backstop for the day purging silently stops working.
      "Netlify-Cache-Tag": `${TAG_PRESS},${pressArticleTag(row.slug)}`,
      "Netlify-CDN-Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
};

export const config: Config = {
  path: "/press/:slug",
  // Static assets win. The four hand-built article directories, the press
  // kit page and the PDFs under /press/ are all served straight from the
  // CDN and never reach this function. The passthrough above is the
  // second line of defence, for the day this flag behaves differently.
  preferStatic: true,
};
