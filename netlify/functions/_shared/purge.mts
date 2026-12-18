import { purgeCache } from "@netlify/functions";

/**
 * Cache-tag purging, so an edit is live the moment it is saved rather
 * than when the CDN window expires.
 *
 * ─── TAGS ───────────────────────────────────────────────────────────
 *   press               every press page — index and articles
 *   press-index         the /press list
 *   press-<slug>        one article
 *   podcasts            the /podcasts page
 *
 * An article carries BOTH `press` and `press-<slug>`, so a change to
 * something shared (the media-contact block, say) can clear every press
 * page with one tag, while an ordinary edit clears only its own.
 *
 * ─── WHY THIS NEVER THROWS ──────────────────────────────────────────
 * Purging is an optimisation, not part of saving. If the token is
 * missing, the API is down, or Netlify changes something, the editor's
 * work is already committed to the database — the only consequence is
 * that the page updates when the CDN window lapses instead of
 * instantly. Letting that failure surface as "Could not save" would be
 * a lie, and would make an editor save again and again against a
 * database that already has their content.
 *
 * So every failure is swallowed and logged. The CDN headers keep a
 * deliberately short s-maxage for exactly this reason: if purging stops
 * working and nobody notices, the site is at worst an hour stale, not
 * a year.
 */

export const TAG_PRESS = "press";
export const TAG_PRESS_INDEX = "press-index";
export const TAG_PODCASTS = "podcasts";

export function pressArticleTag(slug: string): string {
  return `press-${slug}`;
}

export async function purgeTags(tags: string[]): Promise<void> {
  const unique = [...new Set(tags.filter(Boolean))];
  if (!unique.length) return;

  try {
    // purgeCache reads NETLIFY_PURGE_API_TOKEN and SITE_ID from the
    // environment. Without the token it throws, which is why this whole
    // call sits inside the catch.
    await purgeCache({ tags: unique });
  } catch (err: any) {
    console.error("cache purge failed (content is saved):", err?.message ?? err);
  }
}
