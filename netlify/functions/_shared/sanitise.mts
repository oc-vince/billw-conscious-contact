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

/* ──────────────────── article HTML (classic editor) ────────────────
 * The press body is one continuous WYSIWYG field, so the article's
 * STRUCTURE lives in its markup: a call-to-action is an <a> with the
 * site's button classes, an embed is a placeholder <div>, an alignment
 * is a class on a paragraph.
 *
 * That forces a wider allowlist than sanitiseHtml's — but wider in a
 * controlled way:
 *
 *   • `class` is allowed, but only values from CLASS_ALLOW. A class is
 *     a styling hook, and letting arbitrary ones through would let an
 *     editor (or anyone who got hold of one) borrow any class on the
 *     site — including ones that position an element over the page.
 *   • `style` is still never allowed, for the same reason with none of
 *     the upside.
 *   • A video is stored as a placeholder div carrying a provider and an
 *     ID, never as an <iframe>. The renderer builds the iframe. Markup
 *     pasted from an unknown host can therefore never reach a page.
 */

const ARTICLE_TAGS = new Set([
  "p", "br", "strong", "b", "em", "i", "u", "s", "span",
  "h2", "h3", "h4",
  "ul", "ol", "li",
  "blockquote", "hr",
  "a", "figure", "figcaption", "img", "div", "cite",
]);

const CLASS_ALLOW = new Set([
  "btn", "btn-primary", "btn-outline",
  "press-cta-block", "press-img", "press-img-caption",
  "press-blockquote", "press-standout", "press-section-label",
  "press-section-heading", "press-end-mark", "press-subhead",
  "press-dateline", "press-video",
  "align-left", "align-center", "align-right",
]);

const ARTICLE_ATTRS: Record<string, Set<string>> = {
  a: new Set(["href", "title", "class"]),
  img: new Set(["src", "alt", "width", "height", "class"]),
  div: new Set(["class", "data-provider", "data-video", "data-title"]),
  p: new Set(["class"]),
  h2: new Set(["class"]),
  h3: new Set(["class"]),
  h4: new Set(["class"]),
  li: new Set(["class"]),
  ul: new Set(["class"]),
  ol: new Set(["class"]),
  span: new Set(["class"]),
  cite: new Set(["class"]),
  figure: new Set(["class"]),
  figcaption: new Set(["class"]),
  blockquote: new Set(["class"]),
};

/** Keep only the classes we recognise; drop the attribute if none survive. */
function filterClasses(value: string): string | null {
  const kept = String(value)
    .split(/\s+/)
    .filter((c) => CLASS_ALLOW.has(c));
  return kept.length ? kept.join(" ") : null;
}

/**
 * Pull a video id out of whatever was pasted — a watch URL, a share
 * URL, an embed URL, or the bare id.
 */
export function parseVideoRef(raw: string): { provider: "youtube" | "vimeo"; videoId: string } | null {
  const s = String(raw || "").trim();
  if (!s) return null;

  const yt =
    s.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{6,20})/i) ??
    s.match(/^([A-Za-z0-9_-]{11})$/);
  if (yt) return { provider: "youtube", videoId: yt[1] };

  const vm = s.match(/vimeo\.com\/(?:video\/)?(\d{6,12})/i) ?? s.match(/^(\d{6,12})$/);
  if (vm) return { provider: "vimeo", videoId: vm[1] };

  return null;
}

/**
 * An image src for article content. Images come from our own Supabase
 * bucket or from this site — nothing else, so an article can never
 * beacon a third party from a reader's browser.
 */
export function sanitiseImageSrc(raw: string): string | null {
  const u = safeUrl(String(raw || ""));
  if (!u) return null;
  if (u.startsWith("/")) return u.slice(0, 500);
  try {
    const parsed = new URL(u);
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    const ok =
      host.endsWith(".supabase.co") ||
      host === "billwconsciouscontact.com" ||
      host.endsWith(".billwconsciouscontact.com");
    return ok ? u.slice(0, 500) : null;
  } catch {
    return null;
  }
}

export function sanitiseArticleHtml(input: string, maxLength = 400_000): string {
  if (!input) return "";

  let html = String(input).slice(0, maxLength);

  html = html.replace(STRIP_WITH_CONTENT, "");
  html = html.replace(STRIP_DANGLING, "");
  html = html.replace(/<!--[\s\S]*?-->/g, "");

  // Drop malformed video placeholders whole. Rejecting only the opening
  // tag in the walker below would leave the label text and an orphan
  // </div> stranded on the page.
  html = html.replace(
    /<div([^>]*\bclass="[^"]*\bpress-video\b[^"]*"[^>]*)>[\s\S]*?<\/div>/g,
    (match, attrs: string) =>
      /data-provider="(youtube|vimeo)"/.test(attrs) &&
      /data-video="[A-Za-z0-9_-]{1,20}"/.test(attrs)
        ? match
        : ""
  );

  html = html.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (_m, close, rawName, rawAttrs) => {
    const name = String(rawName).toLowerCase();
    if (!ARTICLE_TAGS.has(name)) return "";
    if (close) return `</${name}>`;

    const allowed = ARTICLE_ATTRS[name];
    if (!allowed) return `<${name}>`;

    const kept: string[] = [];
    const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
    let m: RegExpExecArray | null;
    let isVideo = false;
    let provider = "";
    let videoId = "";

    while ((m = attrRe.exec(String(rawAttrs))) !== null) {
      const attr = m[1].toLowerCase();
      const value = m[3] ?? m[4] ?? m[5] ?? "";

      if (attr.startsWith("on")) continue;
      if (!allowed.has(attr)) continue;

      if (attr === "class") {
        const cls = filterClasses(value);
        if (!cls) continue;
        if (cls.split(" ").includes("press-video")) isVideo = true;
        kept.push(`class="${escapeAttr(cls)}"`);
        continue;
      }

      if (attr === "href") {
        const safe = safeUrl(value);
        if (!safe) continue;
        kept.push(`href="${escapeAttr(safe)}"`);
        continue;
      }

      if (attr === "src") {
        const safe = sanitiseImageSrc(value);
        if (!safe) continue;
        kept.push(`src="${escapeAttr(safe)}"`);
        continue;
      }

      if (attr === "data-provider") {
        if (value !== "youtube" && value !== "vimeo") continue;
        provider = value;
        continue;
      }

      if (attr === "data-video") {
        if (!/^[A-Za-z0-9_-]{1,20}$/.test(value)) continue;
        videoId = value;
        continue;
      }

      if (attr === "data-title") {
        kept.push(`data-title="${escapeAttr(sanitiseText(value, 200))}"`);
        continue;
      }

      if ((attr === "width" || attr === "height") && !/^\d{1,4}$/.test(value)) continue;

      kept.push(`${attr}="${escapeAttr(value)}"`);
    }

    // A video placeholder is only kept if BOTH halves survived. A div
    // claiming to be one without a usable id would render as a black box.
    if (isVideo) {
      if (!provider || !videoId) return "";
      kept.push(`data-provider="${provider}"`, `data-video="${escapeAttr(videoId)}"`);
    }

    // An <img> whose src was rejected would render as a broken-image
    // icon in the middle of an article. Drop the element instead.
    if (name === "img" && !kept.some((k) => k.startsWith('src="'))) return "";

    if (name === "a" && kept.some((k) => k.startsWith('href="http'))) {
      kept.push('target="_blank"', 'rel="noopener noreferrer"');
    }

    return `<${name}${kept.length ? " " + kept.join(" ") : ""}>`;
  });

  html = html.replace(/<(?![a-zA-Z/])/g, "&lt;");
  return html.trim();
}

/* The block editor was replaced by the classic single-field editor
 * above. No entry was ever saved in block form, so there is nothing
 * to migrate and nothing left to read it.
 */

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
