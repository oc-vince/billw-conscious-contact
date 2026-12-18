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

/* ───────────────────────── block editor ─────────────────────────
 * The press editor stores an ORDERED ARRAY of typed blocks rather
 * than one blob of HTML. The editor can then drag a CTA button
 * anywhere in the article, and — more importantly — each block type
 * has its own narrow shape, so the public renderer never has to
 * trust free-form markup for anything except the rich-text block.
 *
 * Rule: a block that cannot be understood is DROPPED, not guessed at.
 */

export type Block =
  | { type: "heading"; level: 2 | 3; text: string }
  | { type: "richtext"; html: string }
  | { type: "image"; src: string; alt: string; caption: string }
  | { type: "cta"; label: string; url: string; style: "primary" | "secondary" }
  | { type: "quote"; text: string; attribution: string }
  | { type: "divider" }
  | { type: "video"; provider: "youtube" | "vimeo"; videoId: string; title: string };

const MAX_BLOCKS = 120;

/**
 * Pull a video id out of whatever the editor pasted — a watch URL, a
 * share URL, an embed URL, or the bare id. We store the ID ONLY and
 * build the iframe ourselves at render time, so a pasted <iframe>
 * from an unknown host can never reach a page.
 */
function parseVideo(raw: string): { provider: "youtube" | "vimeo"; videoId: string } | null {
  const s = String(raw || "").trim();
  if (!s) return null;

  const yt =
    s.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{6,20})/i) ??
    s.match(/^([A-Za-z0-9_-]{11})$/);
  if (yt) return { provider: "youtube", videoId: yt[1] };

  const vm =
    s.match(/vimeo\.com\/(?:video\/)?(\d{6,12})/i) ?? s.match(/^(\d{6,12})$/);
  if (vm) return { provider: "vimeo", videoId: vm[1] };

  return null;
}

/**
 * An image src for a block. Images come from our own Supabase bucket
 * or from /images on this site — nothing else, so a block can never
 * beacon a third party from a reader's browser.
 */
function sanitiseImageSrc(raw: string): string | null {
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

export function sanitiseBlocks(raw: unknown): Block[] {
  if (!Array.isArray(raw)) return [];
  const out: Block[] = [];

  for (const item of raw.slice(0, MAX_BLOCKS)) {
    const t = String((item as any)?.type ?? "").toLowerCase();

    if (t === "heading") {
      const text = sanitiseText((item as any)?.text ?? "", 200);
      if (!text) continue;
      const level = (item as any)?.level === 3 ? 3 : 2;
      out.push({ type: "heading", level, text });
      continue;
    }

    if (t === "richtext") {
      const html = sanitiseHtml((item as any)?.html ?? "", 50_000);
      // An empty paragraph is not content; drop it so the page has no gaps.
      if (!html || !sanitiseText(html, 50_000)) continue;
      out.push({ type: "richtext", html });
      continue;
    }

    if (t === "image") {
      const src = sanitiseImageSrc((item as any)?.src ?? "");
      if (!src) continue;
      out.push({
        type: "image",
        src,
        alt: sanitiseText((item as any)?.alt ?? "", 300),
        caption: sanitiseText((item as any)?.caption ?? "", 300),
      });
      continue;
    }

    if (t === "cta") {
      const label = sanitiseText((item as any)?.label ?? "", 80);
      // A CTA may point at a page on this site, so safeUrl (which allows
      // relative paths) rather than sanitiseLinkUrl (which does not).
      const url = safeUrl(String((item as any)?.url ?? ""));
      if (!label || !url) continue;
      out.push({
        type: "cta",
        label,
        url: url.slice(0, 2000),
        style: (item as any)?.style === "secondary" ? "secondary" : "primary",
      });
      continue;
    }

    if (t === "quote") {
      const text = sanitiseText((item as any)?.text ?? "", 1000);
      if (!text) continue;
      out.push({
        type: "quote",
        text,
        attribution: sanitiseText((item as any)?.attribution ?? "", 160),
      });
      continue;
    }

    if (t === "divider") {
      out.push({ type: "divider" });
      continue;
    }

    if (t === "video") {
      const parsed = parseVideo((item as any)?.url ?? (item as any)?.videoId ?? "");
      if (!parsed) continue;
      out.push({
        type: "video",
        provider: parsed.provider,
        videoId: parsed.videoId,
        title: sanitiseText((item as any)?.title ?? "", 200),
      });
      continue;
    }

    // Unknown type — dropped on purpose.
  }

  return out;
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
