import type { Config, Context } from "@netlify/functions";
import { requireAdmin } from "./_shared/admin-auth.mts";
import { selectWhere } from "./_shared/supabase.mts";
import { renderPressArticle, type PressRow, type MediaContact } from "./_shared/render-press.mts";

/**
 * GET /api/admin/preview?id=<uuid> — the article exactly as it will
 * look, drafts included.
 *
 * It renders by ID rather than by slug so a preview works before the
 * entry is published and keeps working if the slug changes. The same
 * renderer as the public page produces it, so what the editor sees is
 * what readers will get — not an approximation that can drift.
 *
 * Behind a session, never cached, never indexed.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function page(html: string, status: number) {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

const plain = (msg: string) =>
  `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">` +
  `<meta name="robots" content="noindex"><title>Preview</title>` +
  `<style>body{background:#0a0a0a;color:#f5f0e6;font-family:system-ui,sans-serif;` +
  `display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center;padding:2rem}` +
  `a{color:#c9a84c}</style></head><body><div><p>${msg}</p></div></body></html>`;

export default async (req: Request, _ctx: Context) => {
  const admin = await requireAdmin(req);
  if (!admin) {
    return page(plain(`Your session has ended. <a href="/bwcc-admin">Sign in</a> and try again.`), 401);
  }

  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!UUID_RE.test(id)) return page(plain("Nothing to preview."), 400);

  try {
    const rows = await selectWhere<PressRow & { is_legacy: boolean }>(
      "cms_press",
      `id=eq.${encodeURIComponent(id)}`,
      "slug,title,excerpt,hero_path,body_html,include_media_contact,status,publish_at,updated_at,is_legacy"
    );
    const row = rows[0];
    if (!row) return page(plain("That entry no longer exists."), 404);

    let contact: MediaContact | null = null;
    if (row.include_media_contact) {
      const s = await selectWhere<{ value: MediaContact }>(
        "cms_settings", "key=eq.media_contact", "value"
      );
      contact = s[0]?.value ?? null;
    }

    return page(renderPressArticle(row, contact, { preview: true }), 200);
  } catch (err: any) {
    console.error("admin-preview failed:", err?.message ?? err);
    return page(plain("Could not build the preview. Please try again."), 502);
  }
};

export const config: Config = {
  path: "/api/admin/preview",
};
