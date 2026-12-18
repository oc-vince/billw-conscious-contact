/**
 * HTML sanitiser for editor content.
 *
 * ─── WHY THIS IS THE MOST IMPORTANT FILE IN THE CMS ─────────────────
 * Whatever an editor pastes ends up rendered on a public page. A single
 * surviving <script>, or an onerror= on an <img>, runs for every
 * visitor, silently, forever. That is worse than a compromised admin
 * account, because nobody notices.
 *
 * So: an ALLOWLIST, never a blocklist. Anything not named here is
 * dropped. Blocklists lose — there is always another encoding, another
 * attribute, another tag nobody thought of.
 *
 * No dependency: a regex-based cleaner is risky in general, but this one
 * runs on content from two trusted-but-careless editors pasting from
 * Word, not on hostile input from the internet. The threat model is "a
 * stray tracking script or mangled markup", and the allowlist means
 * anything unrecognised is discarded rather than interpreted.
 */

const ALLOWED_TAGS = new Set([
  "p", "br", "strong", "b", "em", "i", "u",
  "h2", "h3", "h4",
  "ul", "ol", "li",
  "blockquote",
  "a", "figure", "figcaption", "img",
]);

/** Per-tag attribute allowlist. Everything else is stripped. */
const ALLOWED_ATTRS: Record<string, Set<string>> = {
  a: new Set(["href", "title"]),
  img: new Set(["src", "alt", "width", "height"]),
};

/** Tags whose entire contents must go, not just the tag itself. */
const STRIP_WITH_CONTENT = /<(script|style|iframe|object|embed|noscript|template|svg|math)\b[\s\S]*?<\/\1\s*>/gi;

/** Self-closing or unclosed versions of the same. */
const STRIP_DANGLING = /<\/?(script|style|iframe|object|embed|noscript|template|svg|math)\b[^>]*>/gi;

function safeUrl(raw: string): string | null {
  const url = (raw || "").trim();
  if (!url) return null;

  // Reject control characters and whitespace used to smuggle schemes
  // past naive checks, e.g. "java\tscript:".
  if (/[\u0000-\u001F\u007F]/.test(url)) return null;

  const lower = url.replace(/\s+/g, "").toLowerCase();

  if (lower.startsWith("javascript:")) return null;
  if (lower.startsWith("vbscript:")) return null;
  // data: URLs can carry scripts in an SVG; images come from our own
  // upload path, so there is never a reason to allow one here.
  if (lower.startsWith("data:")) return null;

  if (
    lower.startsWith("http://") ||
    lower.startsWith("https://") ||
    lower.startsWith("mailto:") ||
    url.startsWith("/") ||
    url.startsWith("#")
  ) {
    return url;
  }
  return null;
}

function escapeAttr(v: string): string {
  return v
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Clean a fragment of editor HTML. Returns markup safe to drop straight
 * into a page.
 */
export function sanitiseHtml(input: string, maxLength = 200_000): string {
  if (!input) return "";

  let html = String(input).slice(0, maxLength);

  // 1. whole dangerous elements, contents included
  html = html.replace(STRIP_WITH_CONTENT, "");
  html = html.replace(STRIP_DANGLING, "");

  // 2. HTML comments — conditional comments can hide markup
  html = html.replace(/<!--[\s\S]*?-->/g, "");

  // 3. walk every remaining tag and rebuild it from the allowlist
  html = html.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (_m, close, rawName, rawAttrs) => {
    const name = String(rawName).toLowerCase();
    if (!ALLOWED_TAGS.has(name)) return "";
    if (close) return `</${name}>`;

    const allowed = ALLOWED_ATTRS[name];
    if (!allowed) return `<${name}>`;

    const kept: string[] = [];
    const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
    let m: RegExpExecArray | null;

    while ((m = attrRe.exec(String(rawAttrs))) !== null) {
      const attr = m[1].toLowerCase();
      const value = m[3] ?? m[4] ?? m[5] ?? "";

      // Belt and braces: on* can never be allowlisted, but say so.
      if (attr.startsWith("on")) continue;
      if (!allowed.has(attr)) continue;

      if (attr === "href" || attr === "src") {
        const safe = safeUrl(value);
        if (!safe) continue;
        kept.push(`${attr}="${escapeAttr(safe)}"`);
        continue;
      }

      if ((attr === "width" || attr === "height") && !/^\d{1,4}$/.test(value)) continue;

      kept.push(`${attr}="${escapeAttr(value)}"`);
    }

    // Links leaving the site shouldn't hand the target a window handle.
    if (name === "a" && kept.some((k) => k.startsWith('href="http'))) {
      kept.push('target="_blank"', 'rel="noopener noreferrer"');
    }

    return `<${name}${kept.length ? " " + kept.join(" ") : ""}>`;
  });

  // 4. any stray angle brackets that were not part of a tag
  html = html.replace(/<(?![a-zA-Z/])/g, "&lt;");

  return html.trim();
}

/** Plain text: strip every tag, collapse whitespace. */
export function sanitiseText(input: string, maxLength = 2000): string {
  if (!input) return "";
  return String(input)
    .slice(0, maxLength)
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** A URL for an episode button. Returns null if it isn't usable. */
export function sanitiseLinkUrl(raw: string): string | null {
  const u = safeUrl(raw);
  if (!u) return null;
  // Buttons must go somewhere real, not to a fragment on the page.
  if (!/^https?:\/\//i.test(u) && !/^mailto:/i.test(u)) return null;
  return u.slice(0, 2000);
}

/** URL-safe slug from a title. */
export function slugify(input: string): string {
  return String(input || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}
