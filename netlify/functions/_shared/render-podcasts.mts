/**
 * Builds the /podcasts page from cms_episodes.
 *
 * Same discipline as the press renderer: everything is escaped on
 * output, even though it was sanitised on input. Nothing here is
 * markup — an episode is a show name, a title, a summary and a handful
 * of labelled links — so there is no unescaped value on this page at
 * all.
 */

import { h, NAV, FOOTER, CHROME_SCRIPT, NOSCRIPT_REVEAL, SITE } from "./render-press.mts";

export interface EpisodeRow {
  collection: "interview" | "talk";
  group_name: string | null;
  title: string;
  show_name: string | null;
  duration: string | null;
  summary: string | null;
  links: Array<{ label: string; url: string }> | null;
  sort_date: string | null;
}

function card(ep: EpisodeRow): string {
  const meta = [ep.show_name, ep.duration].filter(Boolean).map((s) => h(s)).join(" &middot; ");
  const links = Array.isArray(ep.links) ? ep.links : [];

  return `
        <article class="pod-card reveal">
          ${meta ? `<p class="pod-meta">${meta}</p>` : ""}
          <h3 class="pod-title">${h(ep.title)}</h3>
          ${ep.summary ? `<p class="pod-summary">${h(ep.summary)}</p>` : ""}
          ${
            links.length
              ? `<p class="pod-links">${links
                  .map(
                    (l, i) =>
                      // The first link is the primary action; the rest are
                      // outlined, which is how multi-part talks read.
                      `<a class="pod-btn${i === 0 ? " pod-btn-primary" : ""}" href="${h(l.url)}" ` +
                      `target="_blank" rel="noopener">${h(l.label)}</a>`
                  )
                  .join("\n            ")}</p>`
              : ""
          }
        </article>`;
}

/**
 * Talks are shown under headings. The group order is taken from the
 * rows as they arrive (newest episode first), so a group whose newest
 * talk is most recent leads — and a new group slots in by itself,
 * without anyone maintaining a list of group names in code.
 */
function groupedTalks(rows: EpisodeRow[]): string {
  const order: string[] = [];
  const byGroup = new Map<string, EpisodeRow[]>();

  for (const ep of rows) {
    const key = ep.group_name || "Other";
    if (!byGroup.has(key)) { byGroup.set(key, []); order.push(key); }
    byGroup.get(key)!.push(ep);
  }

  return order
    .map((g) => `\n        <h3 class="pod-group">${h(g)}</h3>${byGroup.get(g)!.map(card).join("")}`)
    .join("");
}

export function renderPodcasts(rows: EpisodeRow[]): string {
  const interviews = rows.filter((r) => r.collection === "interview");
  const talks = rows.filter((r) => r.collection === "talk");

  const url = `${SITE}/podcasts`;
  const desc =
    "Interviews and A.A. talks with Jay Stinnett — conversations about Bill Wilson, the making of the film, and the spiritual roots of recovery.";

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
  <title>Podcasts | Bill W. Conscious Contact</title>
  <meta name="description" content="${h(desc)}">
  <meta property="og:type" content="article">
  <meta property="og:url" content="${h(url)}">
  <meta property="og:title" content="Podcasts | Bill W. Conscious Contact">
  <meta property="og:description" content="${h(desc)}">
  <meta property="og:image" content="${SITE}/images/OG-image-1200x630.jpg">
  <meta property="og:site_name" content="Bill W. Conscious Contact">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="Podcasts | Bill W. Conscious Contact">
  <meta name="twitter:description" content="${h(desc)}">
  <meta name="twitter:image" content="${SITE}/images/OG-image-1200x630.jpg">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@400;500;600;700&family=Cormorant+Garamond:ital,wght@0,300;0,400;0,500;0,600;1,300;1,400;1,500&family=Inter:wght@300;400;500&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/styles.css">
  <link rel="stylesheet" href="/podcasts.css">
  <link rel="stylesheet" href="/protect.css">
  ${NOSCRIPT_REVEAL}
</head>
<body>
<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-N5GCNJCG"
height="0" width="0" style="display:none;visibility:hidden"><\/iframe></noscript>
${NAV}

  <section class="hero" style="min-height:50vh;background:linear-gradient(to bottom, rgba(10,10,10,0.5), rgba(10,10,10,0.85), var(--black)), url('/images/press-hero-image.jpg') center 20% / cover no-repeat;">
    <div class="hero-pretitle">Listen &amp; Watch</div>
    <h1 class="hero-title" style="font-size:52px;">Podcasts</h1>
    <p class="hero-subtitle">Interviews and A.A. talks with Jay Stinnett</p>
  </section>

  <section class="section-pad" style="background: var(--black-light);">
    <div class="container">
      <div class="pod-wrap">

        <div class="pod-tabs" role="tablist" aria-label="Choose a collection">
          <button class="pod-tab" id="tab-interviews" role="tab" type="button"
                  aria-selected="true" aria-controls="panel-interviews">Interviews</button>
          <button class="pod-tab" id="tab-talks" role="tab" type="button"
                  aria-selected="false" aria-controls="panel-talks">A.A. Talks</button>
        </div>

        <div id="panel-interviews" role="tabpanel" aria-labelledby="tab-interviews">${
          interviews.length
            ? interviews.map(card).join("")
            : `\n        <p class="pod-note">Nothing here just yet.</p>`
        }
        </div>

        <div id="panel-talks" role="tabpanel" aria-labelledby="tab-talks" hidden>${
          talks.length ? groupedTalks(talks) : `\n        <p class="pod-note">Nothing here just yet.</p>`
        }
        </div>

        <p class="pod-note">Recordings belong to the shows and channels that posted them. <em>Bill W. Conscious Contact</em> is not affiliated with or endorsed by Alcoholics Anonymous.</p>

      </div>
    </div>
  </section>

  <section class="section-pad" style="background: var(--black); text-align: center;">
    <div class="container" style="max-width: 700px;">
      <div class="section-label reveal" style="justify-content: center;">Invitations Welcome</div>
      <h2 class="section-heading reveal" style="text-align: center;">Have a Show or an Event?</h2>
      <p class="reveal" style="font-size:1.15rem;font-weight:300;color:rgba(245,240,230,0.7);line-height:1.8;margin-bottom:2rem;">Jay Stinnett speaks with podcasts, conferences and recovery groups about Bill Wilson, the making of the film, and the spiritual roots of recovery. We&rsquo;d love to hear from you.</p>
      <a href="/contact" class="btn btn-primary reveal" style="display:inline-block">Get in Touch</a>
    </div>
  </section>

${FOOTER}
${CHROME_SCRIPT}
  <script>
  (function () {
    var tabs = { 'tab-interviews': 'panel-interviews', 'tab-talks': 'panel-talks' };

    function select(tabId) {
      Object.keys(tabs).forEach(function (id) {
        var on = id === tabId;
        document.getElementById(id).setAttribute('aria-selected', on ? 'true' : 'false');
        document.getElementById(tabs[id]).hidden = !on;
      });
    }

    Object.keys(tabs).forEach(function (id) {
      document.getElementById(id).addEventListener('click', function () { select(id); });
    });

    // Deep links: /podcasts#talks opens that panel directly.
    if (location.hash === '#talks') select('tab-talks');
  })();
  <\/script>
  <script src="/protect.js" defer><\/script>
</body>
</html>`;
}
