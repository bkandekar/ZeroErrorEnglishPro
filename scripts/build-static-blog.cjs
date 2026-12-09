/**
 * build-static-blog.js
 * ----------------------------------------------------------------
 * Generates a real, crawlable static HTML page for every article
 * in ARTICLES (script.js) at:  blog/<slug>/index.html
 *
 * Why: the main site is a hash-routed SPA (#post/<slug>), and
 * Google does not reliably index individual #fragment URLs as
 * separate pages. These static pages give each post a real path
 * (/blog/<slug>/) with full content + proper meta tags, so it can
 * be indexed and ranked on its own.
 *
 * Run this EVERY TIME you add or edit an article in script.js:
 *   node scripts/build-static-blog.cjs
 *
 * It also regenerates sitemap.xml at the repo root with the real
 * blog URLs (plus the homepage and #blog/#books hash entries).
 *
 * UPDATE (Oct 2026):
 *  - Injects the GA4 tag into every static page (ID is read
 *    automatically from index.html, so nothing to edit here).
 *  - Replaces the old Advanced Punctuation Amazon link inside post
 *    bodies with the single correct link (see LINK_FIXES below).
 *
 * UPDATE (Dec 2026):
 *  - Adds the "Buy Direct on SuperProfile" button to the companion
 *    eBook box. Links are read automatically from SUPERPROFILE_LINKS
 *    in script.js, so nothing to edit here.
 * ----------------------------------------------------------------
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SITE_URL = "https://bkandekar.github.io/ZeroErrorEnglishPro";

// ---- Amazon link fixes applied to every post body at build time ----
// Format: [old link, new link]. Add more pairs here if needed.
const LINK_FIXES = [
  ["https://amzn.to/4irsiSu", "https://amzn.to/4yXLKMo"],
];

// ---- GA4: read the Measurement ID from index.html ----
let GA_ID = "";
try {
  const indexSrc = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const m = indexSrc.match(/googletagmanager\.com\/gtag\/js\?id=(G-[A-Z0-9]+)/);
  if (m) GA_ID = m[1];
} catch (e) {
  /* handled below */
}
if (GA_ID) {
  console.log("GA4 ID found in index.html:", GA_ID);
} else {
  console.warn("WARNING: GA4 ID not found in index.html. Static pages will have NO analytics tag.");
}

const GA_SNIPPET = GA_ID
  ? `<script async src="https://www.googletagmanager.com/gtag/js?id=${GA_ID}"></script>
    <script>
      window.dataLayer = window.dataLayer || [];
      function gtag(){dataLayer.push(arguments);}
      gtag('js', new Date());
      gtag('config', '${GA_ID}');
    </script>`
  : "";

// ---- 1. Load ARTICLES + BOOKS out of script.js ----
const scriptSrc = fs.readFileSync(path.join(ROOT, "script.js"), "utf8");

// ---- String-aware scanner: finds the end of the array while ignoring
//      brackets that sit inside strings, template literals or comments ----
function skipString(src, i) {
  const q = src[i];
  i++;
  while (i < src.length) {
    if (src[i] === "\\") { i += 2; continue; }
    if (src[i] === q) return i + 1;
    i++;
  }
  return i;
}

function skipTemplate(src, i) {
  i++; // past opening backtick
  while (i < src.length) {
    const c = src[i];
    if (c === "\\") { i += 2; continue; }
    if (c === "`") return i + 1;
    if (c === "$" && src[i + 1] === "{") { i = skipExpr(src, i + 2); continue; }
    i++;
  }
  return i;
}

function skipExpr(src, i) {
  let depth = 1;
  while (i < src.length) {
    const c = src[i];
    if (c === "'" || c === '"') { i = skipString(src, i); continue; }
    if (c === "`") { i = skipTemplate(src, i); continue; }
    if (c === "{") depth++;
    else if (c === "}") { depth--; if (depth === 0) return i + 1; }
    i++;
  }
  return i;
}

function findArrayEnd(src, start) {
  let depth = 0;
  let i = start;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === "/" && n === "/") { const j = src.indexOf("\n", i); i = j === -1 ? src.length : j; continue; }
    if (c === "/" && n === "*") { const j = src.indexOf("*/", i + 2); i = j === -1 ? src.length : j + 2; continue; }
    if (c === "'" || c === '"') { i = skipString(src, i); continue; }
    if (c === "`") { i = skipTemplate(src, i); continue; }
    if (c === "[") depth++;
    else if (c === "]") { depth--; if (depth === 0) return i + 1; }
    i++;
  }
  return -1;
}

function extractArray(varName, src) {
  const startMarker = `const ${varName} = [`;
  const startIdx = src.indexOf(startMarker);
  if (startIdx === -1) throw new Error(`Could not find ${varName} in script.js`);
  const arrStart = startIdx + startMarker.length - 1; // position of "["
  const arrEnd = findArrayEnd(src, arrStart);
  if (arrEnd === -1) throw new Error(`Could not find the end of ${varName} in script.js (unclosed bracket, quote or backtick?)`);
  const arrText = src.slice(arrStart, arrEnd);
  const startLine = src.slice(0, arrStart).split("\n").length - 1;
  try {
    const vm = require("vm");
    const script = new vm.Script("(" + arrText + ")", { filename: "script.js", lineOffset: startLine });
    return script.runInNewContext({});
  } catch (err) {
    const m = /script\.js:(\d+)/.exec(String(err.stack || ""));
    console.error(`\nERROR while reading ${varName} from script.js: ${err.message}`);
    if (m) {
      const bad = parseInt(m[1], 10);
      const lines = src.split("\n");
      console.error(`Problem is near script.js line ${bad}. Lines around it:`);
      for (let k = Math.max(1, bad - 3); k <= Math.min(lines.length, bad + 3); k++) {
        console.error(`${k === bad ? ">>" : "  "} ${k}: ${lines[k - 1].slice(0, 200)}`);
      }
    }
    throw err;
  }
}

const ARTICLES = extractArray("ARTICLES", scriptSrc);
const BOOKS = extractArray("BOOKS", scriptSrc);

console.log(`Loaded ${ARTICLES.length} articles and ${BOOKS.length} books from script.js`);

// ---- SuperProfile direct-buy links (read from script.js) ----
// If the block is missing or broken, pages are still built, just without the button.
let SUPERPROFILE_LINKS = {};
let SUPERPROFILE_BTN_LABEL = "Buy Direct on SuperProfile";
try {
  const lm = /const SUPERPROFILE_LINKS = (\{[\s\S]*?\n\});/.exec(scriptSrc);
  if (lm) {
    SUPERPROFILE_LINKS = require("vm").runInNewContext("(" + lm[1] + ")", {});
  }
  const bm = /const SUPERPROFILE_BTN_LABEL = "([^"]*)";/.exec(scriptSrc);
  if (bm) SUPERPROFILE_BTN_LABEL = bm[1];
} catch (e) {
  console.warn("WARNING: could not read SUPERPROFILE_LINKS from script.js:", e.message);
}
console.log("SuperProfile links found:", Object.keys(SUPERPROFILE_LINKS).length);

// ---- 2. Load the site's own CSS variables aren't needed here —
//         we just link to the real stylesheet so styling matches ----

function escapeAttr(str) {
  return String(str).replace(/"/g, "&quot;");
}

function applyLinkFixes(html) {
  let out = html;
  for (const [oldLink, newLink] of LINK_FIXES) {
    out = out.split(oldLink).join(newLink);
  }
  return out;
}

function renderPage(article) {
  const companionBook = BOOKS.find((b) => b.id === article.bookId);
  const canonical = `${SITE_URL}/blog/${article.slug}/`;
  const bodyHtml = applyLinkFixes(article.body);

  const spUrl = companionBook ? SUPERPROFILE_LINKS[companionBook.id] : "";
  const spBtn = spUrl
    ? `<a href="${spUrl}" target="_blank" rel="noopener noreferrer" class="btn" style="background:#FFFFFF;color:#0B1F3A;border:2px solid #C9A227;font-weight:700;">${SUPERPROFILE_BTN_LABEL}</a>`
    : "";

  const companionHtml = companionBook
    ? `
        <div style="padding: 28px; border-radius: var(--radius-xl); background: linear-gradient(135deg, #0F1B33, #16264A); color: #FFFFFF; border: 2px solid var(--color-accent); box-shadow: var(--shadow-lg); margin-top: 40px;">
          <span class="badge badge-accent" style="margin-bottom: 12px;">Recommended Companion eBook</span>
          <h3 style="font-size: 20px; color: #FFFFFF; margin-bottom: 8px;">${companionBook.title}</h3>
          <p style="font-size: 13px; color: #CBD5E1; margin-bottom: 16px; line-height: 1.6;">${companionBook.transformation || ""}</p>
          <div style="display: flex; flex-wrap: wrap; gap: 12px; align-items: center;">
            <a href="${applyLinkFixes(companionBook.amazonUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-accent">Buy on Amazon KDP</a>
            ${spBtn}
            <a href="${SITE_URL}/#book/${companionBook.slug}" class="btn btn-secondary" style="background: rgba(255,255,255,0.1); color: #FFFFFF; border-color: rgba(255,255,255,0.2);">Explore Book Overview</a>
          </div>
        </div>`
    : "";

  return `<!doctype html>
<html lang="en" data-theme="light">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${article.title} | ZeroErrorEnglishPro</title>
    <meta name="description" content="${escapeAttr(article.description)}" />
    <link rel="canonical" href="${canonical}" />

    <meta property="og:title" content="${escapeAttr(article.title)}" />
    <meta property="og:description" content="${escapeAttr(article.description)}" />
    <meta property="og:type" content="article" />
    <meta property="og:url" content="${canonical}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeAttr(article.title)}" />
    <meta name="twitter:description" content="${escapeAttr(article.description)}" />

    ${GA_SNIPPET}

    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Manrope:wght@600;700;800&display=swap" rel="stylesheet">

    <link rel="stylesheet" href="${SITE_URL}/style.css" />
    <style>.post-body a[href^="#post/"]:not(.btn),
.post-body a[href*="/ZeroErrorEnglishPro/blog/"]:not(.btn),
.post-body a[href*="#book/"]:not(.btn){color:#1D4ED8 !important;font-weight:600;text-decoration:underline !important;text-decoration-thickness:1.5px;text-underline-offset:3px;}
.post-body a[href^="#post/"]:not(.btn):hover,
.post-body a[href*="/ZeroErrorEnglishPro/blog/"]:not(.btn):hover,
.post-body a[href*="#book/"]:not(.btn):hover{color:#B45309 !important;}
html.dark .post-body a[href^="#post/"]:not(.btn),
html.dark .post-body a[href*="/ZeroErrorEnglishPro/blog/"]:not(.btn),
html.dark .post-body a[href*="#book/"]:not(.btn){color:#7DB3FF !important;}
html.dark .post-body a[href^="#post/"]:not(.btn):hover,
html.dark .post-body a[href*="/ZeroErrorEnglishPro/blog/"]:not(.btn):hover,
html.dark .post-body a[href*="#book/"]:not(.btn):hover{color:#F5C542 !important;}</style>
  </head>
  <body>
    <header class="site-header">
      <div class="container">
        <div class="nav-container">
          <a href="${SITE_URL}/" class="brand-logo">
            <div class="logo-badge">ZE</div>
            <div>
              <div class="brand-text"><span>ZeroError<span class="brand-highlight">English</span></span><span class="brand-pro-tag">Pro</span></div>
              <div class="brand-subtitle">Competitive Exam Grammar Series</div>
            </div>
          </a>
        </div>
      </div>
    </header>

    <article class="container section" style="max-width: 860px;">
      <div style="margin-bottom: 24px;">
        <a href="${SITE_URL}/#blog" style="font-size: 13px; color: var(--color-primary); font-weight: 700;">&larr; Back to all articles</a>
      </div>

      <div style="margin-bottom: 20px;">
        <span class="badge badge-primary" style="margin-right: 8px;">${article.category}</span>
        <span class="badge badge-accent">${article.readingTime}</span>
      </div>

      <h1 style="font-size: clamp(28px, 4vw, 42px); margin-bottom: 20px;">${article.title}</h1>
      <p style="font-size: 16px; color: var(--text-secondary); margin-bottom: 28px; line-height: 1.65;">
        ${article.description}
      </p>

      <div style="padding: 16px 20px; border-radius: var(--radius-lg); background-color: var(--color-primary-subtle); border: 1px solid var(--color-primary-border); margin-bottom: 36px;">
        <div style="font-size: 11px; font-weight: 800; text-transform: uppercase; color: var(--color-primary); margin-bottom: 4px;">Core Governing Rule Formula:</div>
        <div style="font-family: monospace; font-size: 14px; font-weight: 700; color: var(--color-primary);">${article.formula}</div>
      </div>

      <div class="post-body" style="font-size: 15px; line-height: 1.75; color: var(--text-primary); margin-bottom: 48px;">
        ${bodyHtml}
      </div>

      ${companionHtml}
    </article>

    <footer class="container section" style="text-align:center; font-size: 13px; color: var(--text-secondary);">
      <a href="${SITE_URL}/">ZeroErrorEnglishPro</a> — English Grammar Made Exam-Ready
    </footer>
  </body>
</html>
`;
}

// ---- 3. Write blog/<slug>/index.html for every article ----
const blogDir = path.join(ROOT, "blog");
fs.mkdirSync(blogDir, { recursive: true });

for (const article of ARTICLES) {
  const dir = path.join(blogDir, article.slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), renderPage(article), "utf8");
  console.log("Generated:", `blog/${article.slug}/index.html`);
}

// ---- 4. Regenerate sitemap.xml at repo root ----
const urls = [
  { loc: `${SITE_URL}/`, priority: "1.0", changefreq: "weekly" },
  { loc: `${SITE_URL}/#blog`, priority: "0.9", changefreq: "weekly" },
  { loc: `${SITE_URL}/#books`, priority: "0.8", changefreq: "monthly" },
  ...ARTICLES.map((a) => ({
    loc: `${SITE_URL}/blog/${a.slug}/`,
    priority: "0.8",
    changefreq: "monthly",
  })),
];

const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (u) => `  <url>
    <loc>${u.loc}</loc>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`
  )
  .join("\n")}
</urlset>
`;

fs.writeFileSync(path.join(ROOT, "sitemap.xml"), sitemapXml, "utf8");
console.log("Regenerated: sitemap.xml with", urls.length, "URLs");

// ---- 5. Ensure GitHub Pages doesn't run Jekyll processing ----
fs.writeFileSync(path.join(ROOT, ".nojekyll"), "", "utf8");
console.log("Ensured: .nojekyll");

console.log("\nDone. Each post now has a real URL at /blog/<slug>/ in addition to the SPA's #post/<slug> view.");
