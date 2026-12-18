/**
 * Turns a cms_press row into a finished HTML page.
 *
 * ─── THE ONE RULE ──────────────────────────────────────────────────
 * Everything here escapes on OUTPUT, even though the same values were
 * sanitised on input. Two independent defences, because they fail in
 * different ways: the input sanitiser could have a gap, and a row could
 * be edited straight in the Supabase dashboard, bypassing it entirely.
 *
 * The single exception is a richtext block's `html`, which is markup by
 * definition — that is the one value the input allowlist has to be
 * right about, which is why sanitise.mts is written the way it is.
 */


// Shared with render-podcasts.mts: the nav, footer and scroll/reveal
// script are the site's chrome, not the press page's.
export const SITE = "https://billwconsciouscontact.com";

/** Escape for text content and double-quoted attributes. */
export function h(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface PressRow {
  slug: string;
  title: string;
  excerpt: string | null;
  hero_path: string | null;
  body_html: string | null;
  include_media_contact: boolean;
  status: string;
  publish_at: string | null;
  updated_at?: string | null;
}

export interface MediaContact {
  intro?: string; name?: string; role?: string;
  email?: string; phone?: string; website?: string; url?: string;
}

function longDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
  });
}

/** Absolute URL for og:image and the like. A stored path may be either. */
function absolute(path: string | null | undefined): string {
  if (!path) return `${SITE}/images/OG-image-1200x630.jpg`;
  if (/^https?:\/\//i.test(path)) return path;
  return `${SITE}${path.startsWith("/") ? "" : "/"}${path}`;
}

/* ── article body ───────────────────────────────────────────────── */

/**
 * The body is one field of sanitised HTML. The only thing left to do at
 * render time is turn each video placeholder into a real iframe.
 *
 * Storing the placeholder rather than the iframe is what keeps the
 * embed safe: the provider and ID were validated on the way in, and the
 * src is BUILT here from two fixed templates. Markup pasted from an
 * unknown host has nowhere to go.
 */
export function expandVideos(html: string): string {
  // The placeholder carries visible label text in the editor ("▶ YouTube
  // video"), so the whole element has to go, not just its opening tag.
  // These divs are created by us and never nested, so a lazy match to
  // the first </div> is exact.
  return html.replace(
    /<div([^>]*\bclass="[^"]*\bpress-video\b[^"]*"[^>]*)>[\s\S]*?<\/div>/g,
    (_match, attrs: string) => {
      const provider = /data-provider="(youtube|vimeo)"/.exec(attrs)?.[1];
      const videoId = /data-video="([A-Za-z0-9_-]{1,20})"/.exec(attrs)?.[1];
      const title = /data-title="([^"]*)"/.exec(attrs)?.[1] || "Video";
      if (!provider || !videoId) return "";

      const src =
        provider === "youtube"
          ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}`
          : `https://player.vimeo.com/video/${encodeURIComponent(videoId)}`;

      return (
        `<div class="press-video">` +
        `<iframe src="${h(src)}" title="${title}" loading="lazy" ` +
        `allow="accelerometer; clipboard-write; encrypted-media; picture-in-picture" ` +
        `allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>` +
        `</div>`
      );
    }
  );
}


function mediaContactHtml(c: MediaContact): string {
  const line: string[] = [];
  if (c.name) line.push(h(c.name));
  if (c.email) line.push(`<a href="mailto:${h(c.email)}">${h(c.email)}</a>`);
  if (c.phone) line.push(`<a href="tel:${h(c.phone.replace(/[^\d+]/g, ""))}">${h(c.phone)}</a>`);

  return (
    `<div class="press-media-cta reveal">` +
    (c.intro ? `<p><em>${h(c.intro)}</em></p>` : "") +
    (line.length ? `<p>${line.join(" &bull; ")}</p>` : "") +
    (c.website
      ? `<p style="margin-top:1rem"><a href="${h(c.url || SITE)}" style="font-family:var(--font-display);letter-spacing:0.08em;font-size:1rem;color:var(--gold)">${h(c.website)}</a></p>`
      : "") +
    `</div>` +
    `<div class="press-contact-box reveal"><h4>Media Contact</h4><p>` +
    [
      c.name && c.role ? `${h(c.name)}, ${h(c.role)}` : h(c.name || ""),
      c.email ? `<a href="mailto:${h(c.email)}">${h(c.email)}</a>` : "",
      c.phone ? `<a href="tel:${h(c.phone.replace(/[^\d+]/g, ""))}">${h(c.phone)}</a>` : "",
      c.website ? `<a href="${h(c.url || SITE)}">${h(c.website)}</a>` : "",
    ].filter(Boolean).join("<br>") +
    `</p></div>`
  );
}

/* ── page chrome ─────────────────────────────────────────────────── */

export const NAV = `
  <nav id="navbar">
    <a href="/" class="nav-logo">
      <span class="nav-logo-small">Bill W.</span>
      <span class="nav-logo-main">Conscious Contact</span>
    </a>
    <ul class="nav-links" id="navLinks">
      <li><a href="/film">Film</a></li>
      <li><a href="/book">Book</a></li>
      <li><a href="/stepping-stones">Stepping Stones</a></li>
      <li><a href="/press">Press</a></li>
      <li><a href="/events">Events</a></li>
      <li><a href="/library">For Libraries</a></li>
      <li><a href="/purchase" class="nav-cta">Purchase</a></li>
    </ul>
    <div class="nav-auth"></div>
    <div class="mobile-toggle" onclick="document.getElementById('navLinks').classList.toggle('open'); this.classList.toggle('open')">
      <span></span><span></span><span></span>
    </div>
  </nav>`;

export const FOOTER = `
  <footer>
    <div class="footer-grid">
      <div class="footer-brand">
        <h3>Bill W. Conscious Contact</h3>
        <p>Based on the award-winning documentary film. Produced by Jay Stinnett. Directed by Kevin Hanlon.</p>
      </div>
      <div class="footer-col">
        <h4>Explore</h4>
        <a href="/">Home</a><a href="/film">The Film</a><a href="/book">The Book</a><a href="/stepping-stones">Stepping Stones</a>
      </div>
      <div class="footer-col">
        <h4>Connect</h4>
        <a href="/press">Press</a><a href="/library">Library</a><a href="/events">Events</a><a href="/contact">Contact</a>
      </div>
      <div class="footer-col">
        <h4>Legal</h4>
        <a href="/privacy-policy">Privacy Policy</a><a href="/terms-and-conditions">Terms of Service</a>
      </div>
      <div class="footer-book">
        <h4>The Book</h4>
        <p>Published by Muse Bookings LLC &middot; Sedona, Arizona<br>
        &copy; 2026 Bill W. Conscious Contact. All rights reserved.<br>
        A Jay Stinnett Production</p>
      </div>
    </div>
    <div class="footer-bottom">
      <p>&copy; 2026 Bill W. Conscious Contact. Muse Bookings LLC. All rights reserved.</p>
      <p>A Jay Stinnett Production</p>
    </div>
  </footer>`;

export const CHROME_SCRIPT = `
  <script>
    var navbar = document.getElementById('navbar');
    window.addEventListener('scroll', function () {
      navbar.classList.toggle('scrolled', window.scrollY > 50);
    });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) e.target.classList.add('visible'); });
    }, { threshold: 0.1, rootMargin: '0px 0px -50px 0px' });
    document.querySelectorAll('.reveal').forEach(function (el) { io.observe(el); });
    document.querySelectorAll('.nav-links a').forEach(function (a) {
      a.addEventListener('click', function () {
        document.getElementById('navLinks').classList.remove('open');
      });
    });
  <\/script>`;

/* .reveal starts at opacity 0 and the observer above fades it in. If the
 * script never runs — blocked, or an old browser — the whole article
 * would be invisible, so say so in markup rather than leave a blank page. */
export const NOSCRIPT_REVEAL =
  `<noscript><style>.reveal{opacity:1!important;transform:none!important}</style></noscript>`;

/* ── the page ────────────────────────────────────────────────────── */

export function renderPressArticle(
  row: PressRow,
  contact: MediaContact | null,
  opts: { preview?: boolean } = {}
): string {
  const body = expandVideos(row.body_html || "");
  const url = `${SITE}/press/${row.slug}`;
  const desc = row.excerpt || `${row.title} — Bill W. Conscious Contact.`;
  const hero = absolute(row.hero_path);
  const dateLine = longDate(row.publish_at);

  // A preview is never indexed and never cached — it may be a draft, and
  // it is reached only with an admin session.
  const robots = opts.preview
    ? `<meta name="robots" content="noindex, nofollow, noarchive">`
    : `<meta name="robots" content="index, follow">`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<!-- Google Tag Manager -->
<script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
})(window,document,'script','dataLayer','GTM-N5GCNJCG');<\/script>
<!-- End Google Tag Manager -->
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="icon" type="image/png" href="/images/favicon.png">
  <link rel="canonical" href="${h(url)}">
  ${robots}
  <title>${h(row.title)} | Bill W. Conscious Contact</title>
  <meta name="description" content="${h(desc)}">
  <meta property="og:type" content="article">
  <meta property="og:url" content="${h(url)}">
  <meta property="og:title" content="${h(row.title)}">
  <meta property="og:description" content="${h(desc)}">
  <meta property="og:image" content="${h(hero)}">
  <meta property="og:site_name" content="Bill W. Conscious Contact">
  <meta property="og:locale" content="en_US">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${h(row.title)}">
  <meta name="twitter:description" content="${h(desc)}">
  <meta name="twitter:image" content="${h(hero)}">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@400;500;600;700&family=Cormorant+Garamond:ital,wght@0,300;0,400;0,500;0,600;1,300;1,400;1,500&family=Inter:wght@300;400;500&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/styles.css">
  <link rel="stylesheet" href="/press-article.css">
  <link rel="stylesheet" href="/protect.css">
  ${NOSCRIPT_REVEAL}
  <script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@type": "NewsArticle",
    headline: row.title,
    description: desc,
    image: [hero],
    datePublished: row.publish_at ?? undefined,
    dateModified: row.updated_at ?? row.publish_at ?? undefined,
    mainEntityOfPage: url,
    publisher: {
      "@type": "Organization",
      name: "Bill W. Conscious Contact",
      logo: { "@type": "ImageObject", url: `${SITE}/images/logo.png` },
    },
  }).replace(/</g, "\\u003c")}<\/script>
</head>
<body>
<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-N5GCNJCG"
height="0" width="0" style="display:none;visibility:hidden"><\/iframe></noscript>
${opts.preview ? `<div class="press-draft-bar">Preview &mdash; ${h(row.status === "published" ? "published" : "not published yet")}. Only you can see this page.</div>` : ""}
${NAV}

  <section class="hero" style="min-height:50vh;background:linear-gradient(to bottom, rgba(10,10,10,0.5), rgba(10,10,10,0.85), var(--black)), url('${h(row.hero_path || "/images/press-hero-image.jpg")}') center 20% / cover no-repeat;">
    <div class="hero-pretitle">Press</div>
    <h1 class="hero-title" style="font-size:52px;max-width:1120px;">${h(row.title)}</h1>
    ${dateLine ? `<p class="hero-subtitle">${h(dateLine)}</p>` : ""}
  </section>

  <section class="section-pad" style="background: var(--black-light);">
    <div class="container">
      <div class="press-release">
        <div class="reveal" style="text-align:center;margin-bottom:3rem;">
          <div class="press-badge">For Immediate Release</div>
        </div>
        ${row.excerpt ? `<div class="reveal" style="text-align:center;"><p class="press-subhead">${h(row.excerpt)}</p></div><hr class="press-rule">` : ""}
        <div class="press-body reveal">${body}</div>
        <div class="press-end-mark reveal"># # #</div>
        ${row.include_media_contact && contact ? mediaContactHtml(contact) : ""}
      </div>
    </div>
  </section>

${FOOTER}
${CHROME_SCRIPT}
  <script src="/protect.js"><\/script>
</body>
</html>`;
}

/* ── the index ───────────────────────────────────────────────────── */

export interface PressListRow {
  slug: string;
  title: string;
  excerpt: string | null;
  hero_path: string | null;
  link_url: string | null;
  publish_at: string | null;
}

/**
 * Where an index card points.
 *
 * `link_url` wins when it is set — that is how the Press Kit card sends
 * readers to a page that isn't a press article at all. Otherwise the
 * entry has a page of its own.
 */
function entryHref(row: PressListRow): string {
  const link = (row.link_url || "").trim();
  if (link) return link;
  return `/press/${row.slug}`;
}

function entryCard(row: PressListRow): string {
  const href = entryHref(row);
  const img = row.hero_path || "/images/press-hero-image.jpg";
  const date = longDate(row.publish_at);

  return `
        <article class="press-entry reveal">
          <a href="${h(href)}" class="press-entry-image-link" tabindex="-1" aria-hidden="true">
            <img src="${h(img)}" alt="" class="press-entry-img" loading="lazy" decoding="async">
          </a>
          <div class="press-entry-body">
            ${date ? `<div class="press-entry-date">${h(date)}</div>` : ""}
            <h2 class="press-entry-title"><a href="${h(href)}">${h(row.title)}</a></h2>
            ${row.excerpt ? `<p class="press-entry-summary">${h(row.excerpt)}</p>` : ""}
            <a href="${h(href)}" class="press-entry-btn">Read More</a>
          </div>
        </article>`;
}

export function renderPressIndex(rows: PressListRow[]): string {
  const url = `${SITE}/press`;
  const desc =
    "Browse press releases and media resources for Bill W. Conscious Contact, including official announcements and media coverage.";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<!-- Google Tag Manager -->
<script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
})(window,document,'script','dataLayer','GTM-N5GCNJCG');<\/script>
<!-- End Google Tag Manager -->
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="icon" type="image/png" href="/images/favicon.png">
  <link rel="canonical" href="${h(url)}">
  <meta name="robots" content="index, follow">
  <title>Press Releases &amp; Media Resources | Bill W. Conscious Contact</title>
  <meta name="description" content="${h(desc)}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${h(url)}">
  <meta property="og:title" content="Press Releases &amp; Media Resources">
  <meta property="og:description" content="${h(desc)}">
  <meta property="og:image" content="${SITE}/images/OG-image-1200x630.jpg">
  <meta property="og:site_name" content="Bill W. Conscious Contact">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="Press Releases &amp; Media Resources">
  <meta name="twitter:description" content="${h(desc)}">
  <meta name="twitter:image" content="${SITE}/images/OG-image-1200x630.jpg">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@400;500;600;700&family=Cormorant+Garamond:ital,wght@0,300;0,400;0,500;0,600;1,300;1,400;1,500&family=Inter:wght@300;400;500&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/styles.css">
  <link rel="stylesheet" href="/press-list.css">
  <link rel="stylesheet" href="/protect.css">
  ${NOSCRIPT_REVEAL}
  <script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Press Room & Media Resources",
    headline: "Press Releases & Media Resources",
    description: desc,
    url,
    publisher: { "@type": "Organization", name: "Bill W. Conscious Contact", url: SITE },
  }).replace(/</g, "\\u003c")}<\/script>
</head>
<body>
<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-N5GCNJCG"
height="0" width="0" style="display:none;visibility:hidden"><\/iframe></noscript>
${NAV}

  <section class="hero" style="min-height:50vh;background:linear-gradient(to bottom, rgba(10,10,10,0.5), rgba(10,10,10,0.85), var(--black)), url('/images/press-hero-image.jpg') center 20% / cover no-repeat;">
    <div class="hero-pretitle">Press</div>
    <h1 class="hero-title" style="font-size:52px;">Press Releases &amp; Media Resources</h1>
  </section>

  <section class="section-pad" style="background: var(--black-light);">
    <div class="container">
      <div class="press-list">${
        rows.length
          ? rows.map(entryCard).join("\n")
          : `<p class="press-entry-summary" style="text-align:center">Nothing here just yet. Please check back soon.</p>`
      }
      </div>
    </div>
  </section>

${FOOTER}
${CHROME_SCRIPT}
  <script src="/protect.js"><\/script>
</body>
</html>`;
}

/** The page shown when a slug matches nothing. */
export function renderPressNotFound(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="robots" content="noindex">
  <title>Not found | Bill W. Conscious Contact</title>
  <link rel="icon" type="image/png" href="/images/favicon.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@400;500;600&family=Inter:wght@300;400&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
${NAV}
  <section class="hero" style="min-height:60vh">
    <div class="hero-pretitle">Press</div>
    <h1 class="hero-title" style="font-size:42px">We couldn't find that page</h1>
    <p class="hero-subtitle">It may have been moved or unpublished.</p>
    <p style="margin-top:2rem"><a href="/press" class="btn btn-primary" style="display:inline-block">All press</a></p>
  </section>
${FOOTER}
</body>
</html>`;
}
