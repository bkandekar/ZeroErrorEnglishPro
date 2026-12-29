
/**
 * build-static-blog.cjs
 * ----------------------------------------------------------------
 * Generates crawlable static HTML pages for:
 * 1. Legacy articles from script.js
 * 2. New Markdown articles from content/posts/
 *
 * Output:
 * blog/<slug>/index.html
 *
 * Scheduled publishing:
 * - draft: never published
 * - scheduled: published automatically on/after publishDate
 * - published: published on/after publishDate
 *
 * Date timezone: Asia/Kolkata (IST)
 *
 * Also preserves:
 * - Existing ARTICLES and BOOKS
 * - Amazon KDP links
 * - SuperProfile direct-buy links
 * - GA4 analytics
 * - SEO metadata
 * - Sitemap generation
 * - GitHub Pages .nojekyll
 *
 * Required packages:
 * gray-matter
 * markdown-it
 *
 * Run:
 * node scripts/build-static-blog.cjs
 * ----------------------------------------------------------------
 */

const fs = require("fs");
const path = require("path");

const matter = require("gray-matter");
const MarkdownIt = require("markdown-it");

const md = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: true
});

const ROOT = path.resolve(__dirname, "..");
const SITE_URL = "https://bkandekar.github.io/ZeroErrorEnglishPro";

// ---- Amazon link fixes applied to every post body ----

const LINK_FIXES = [
  ["https://amzn.to/4irsiSu", "https://amzn.to/4yXLKMo"],
];

// ---- GA4: read Measurement ID from index.html ----

let GA_ID = "";

try {
  const indexSrc = fs.readFileSync(
    path.join(ROOT, "index.html"),
    "utf8"
  );

  const m = indexSrc.match(
    /googletagmanager\.com\/gtag\/js\?id=(G-[A-Z0-9]+)/
  );

  if (m) GA_ID = m[1];

} catch (e) {
  console.warn("WARNING: Could not read index.html:", e.message);
}

if (GA_ID) {
  console.log("GA4 ID found in index.html:", GA_ID);
} else {
  console.warn(
    "WARNING: GA4 ID not found. Static pages will have NO analytics tag."
  );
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

// ---- 1. Read script.js ----

const scriptSrc = fs.readFileSync(
  path.join(ROOT, "script.js"),
  "utf8"
);

// ---- String-aware scanner ----

function skipString(src, i) {
  const q = src[i];
  i++;

  while (i < src.length) {
    if (src[i] === "\\") {
      i += 2;
      continue;
    }

    if (src[i] === q) return i + 1;

    i++;
  }

  return i;
}

function skipTemplate(src, i) {
  i++;

  while (i < src.length) {
    const c = src[i];

    if (c === "\\") {
      i += 2;
      continue;
    }

    if (c === "`") return i + 1;

    if (c === "$" && src[i + 1] === "{") {
      i = skipExpr(src, i + 2);
      continue;
    }

    i++;
  }

  return i;
}

function skipExpr(src, i) {
  let depth = 1;

  while (i < src.length) {
    const c = src[i];

    if (c === "'" || c === '"') {
      i = skipString(src, i);
      continue;
    }

    if (c === "`") {
      i = skipTemplate(src, i);
      continue;
    }

    if (c === "{") depth++;

    else if (c === "}") {
      depth--;
      if (depth === 0) return i + 1;
    }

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

    if (c === "/" && n === "/") {
      const j = src.indexOf("\n", i);
      i = j === -1 ? src.length : j;
      continue;
    }

    if (c === "/" && n === "*") {
      const j = src.indexOf("*/", i + 2);
      i = j === -1 ? src.length : j + 2;
      continue;
    }

    if (c === "'" || c === '"') {
      i = skipString(src, i);
      continue;
    }

    if (c === "`") {
      i = skipTemplate(src, i);
      continue;
    }

    if (c === "[") depth++;

    else if (c === "]") {
      depth--;
      if (depth === 0) return i + 1;
    }

    i++;
  }

  return -1;
}

function extractArray(varName, src) {
  const startMarker = `const ${varName} = [`;
  const startIdx = src.indexOf(startMarker);

  if (startIdx === -1) {
    throw new Error(`Could not find ${varName} in script.js`);
  }

  const arrStart = startIdx + startMarker.length - 1;
  const arrEnd = findArrayEnd(src, arrStart);

  if (arrEnd === -1) {
    throw new Error(
      `Could not find the end of ${varName} in script.js`
    );
  }

  const arrText = src.slice(arrStart, arrEnd);
  const startLine = src.slice(0, arrStart).split("\n").length - 1;

  try {
    const vm = require("vm");

    const script = new vm.Script(
      "(" + arrText + ")",
      {
        filename: "script.js",
        lineOffset: startLine
      }
    );

    return script.runInNewContext({});

  } catch (err) {
    const m = /script\.js:(\d+)/.exec(
      String(err.stack || "")
    );

    console.error(
      `ERROR while reading ${varName}: ${err.message}`
    );

    if (m) {
      const bad = parseInt(m[1], 10);
      const lines = src.split("\n");

      console.error(`Problem near script.js line ${bad}:`);

      for (
        let k = Math.max(1, bad - 3);
        k <= Math.min(lines.length, bad + 3);
        k++
      ) {
        console.error(
          `${k === bad ? ">>" : "  "} ${k}: ${lines[k - 1].slice(0, 200)}`
        );
      }
    }

    throw err;
  }
}

// ---- 2. Load legacy ARTICLES and BOOKS ----

const LEGACY_ARTICLES = extractArray("ARTICLES", scriptSrc);
const BOOKS = extractArray("BOOKS", scriptSrc);

console.log(
  `Loaded ${LEGACY_ARTICLES.length} legacy articles and ${BOOKS.length} books.`
);

// ---- 3. SuperProfile direct-buy links ----

let SUPERPROFILE_LINKS = {};
let SUPERPROFILE_BTN_LABEL = "Buy Direct on SuperProfile";

try {
  const lm = /const SUPERPROFILE_LINKS = (\{[\s\S]*?\n\});/.exec(
    scriptSrc
  );

  if (lm) {
    SUPERPROFILE_LINKS = require("vm").runInNewContext(
      "(" + lm[1] + ")",
      {}
    );
  }

  const bm = /const SUPERPROFILE_BTN_LABEL = "([^"]*)";/.exec(
    scriptSrc
  );

  if (bm) {
    SUPERPROFILE_BTN_LABEL = bm[1];
  }

} catch (e) {
  console.warn(
    "WARNING: Could not read SUPERPROFILE_LINKS:",
    e.message
  );
}

console.log(
  "SuperProfile links found:",
  Object.keys(SUPERPROFILE_LINKS).length
);

// ---- 4. India timezone date ----

function getIndiaDate() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());

  const values = {};

  for (const part of parts) {
    if (part.type !== "literal") {
      values[part.type] = part.value;
    }
  }

  return `${values.year}-${values.month}-${values.day}`;
}

// ---- 5. Normalize publication date ----

function normalizePublishDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }

  return String(value || "").trim().slice(0, 10);
}

// ---- 6. Load CMS Markdown articles ----

function loadCmsArticles() {
  const postsDir = path.join(ROOT, "content", "posts");

  if (!fs.existsSync(postsDir)) {
    console.log(
      "CMS posts folder not found. Using legacy articles only."
    );

    return [];
  }

  const today = getIndiaDate();

  console.log("India publication date:", today);

  const files = fs.readdirSync(postsDir)
    .filter(file => file.toLowerCase().endsWith(".md"))
    .sort();

  const articles = [];
  const cmsSlugs = new Set();

  for (const file of files) {
    const fullPath = path.join(postsDir, file);

    const parsed = matter(
      fs.readFileSync(fullPath, "utf8")
    );

    const data = parsed.data || {};

    const slug = String(data.slug || "")
      .trim()
      .toLowerCase();

    if (
      !slug ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
    ) {
      throw new Error(`Invalid or missing slug in ${file}`);
    }

    if (cmsSlugs.has(slug)) {
      throw new Error(`Duplicate CMS slug: ${slug}`);
    }

    cmsSlugs.add(slug);

    if (!data.title || !data.description || !data.publishDate) {
      throw new Error(
        `Missing title, description or publishDate in ${file}`
      );
    }

    const publishDate = normalizePublishDate(data.publishDate);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(publishDate)) {
      throw new Error(`Invalid publishDate in ${file}`);
    }

    const dateCheck = new Date(
      `${publishDate}T00:00:00Z`
    );

    if (
      Number.isNaN(dateCheck.getTime()) ||
      dateCheck.toISOString().slice(0, 10) !== publishDate
    ) {
      throw new Error(
        `Invalid calendar date in ${file}`
      );
    }

    const status = String(data.status || "")
      .trim()
      .toLowerCase();

    if (!["draft", "published", "scheduled"].includes(status)) {
      throw new Error(`Invalid status in ${file}`);
    }

    // Draft posts are never published.
    // Scheduled posts publish automatically when their date arrives.
    // Published posts are also date-checked.

    const isDue =
      (status === "scheduled" || status === "published") &&
      publishDate <= today;

    if (!isDue) {
      console.log(
        `Waiting: ${slug} | ${status} | ${publishDate}`
      );

      continue;
    }

    const bookId = Number(data.bookId || 0);

    if (!Number.isFinite(bookId)) {
      throw new Error(`Invalid bookId in ${file}`);
    }

    articles.push({
      slug,
      title: String(data.title),
      category: String(data.category || "English Grammar"),
      publishDate,
      status: "published",
      description: String(data.description),
      readingTime: String(data.readingTime || "5 min read"),
      difficulty: String(data.difficulty || "Intermediate"),
      bookId,
      formula: String(data.formula || ""),
      body: md.render(parsed.content || "")
    });

    console.log(
      `READY TO PUBLISH: ${slug} | ${publishDate}`
    );
  }

  return articles;
}

const CMS_ARTICLES = loadCmsArticles();

// ---- 7. Prevent duplicate article URLs ----

const legacySlugs = new Set(
  LEGACY_ARTICLES.map(article => article.slug)
);

for (const article of CMS_ARTICLES) {
  if (legacySlugs.has(article.slug)) {
    throw new Error(
      `Duplicate slug found in legacy and CMS articles: ${article.slug}`
    );
  }
}

const ARTICLES = [
  ...LEGACY_ARTICLES,
  ...CMS_ARTICLES
];

console.log(
  `Total articles: ${ARTICLES.length} ` +
  `(${LEGACY_ARTICLES.length} legacy + ${CMS_ARTICLES.length} CMS due)`
);

// ---- 8. HTML escaping ----

function escapeAttr(str) {
  return String(str ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

// ---- 9. Amazon link fixes ----

function applyLinkFixes(html) {
  let out = String(html ?? "");

  for (const [oldLink, newLink] of LINK_FIXES) {
    out = out.split(oldLink).join(newLink);
  }

  return out;
}

// ---- 10. Render static article page ----

function renderPage(article) {
  const companionBook = BOOKS.find(
    b => b.id === article.bookId
  );

  const canonical =
    `${SITE_URL}/blog/${article.slug}/`;

  const bodyHtml = applyLinkFixes(article.body);

  const spUrl = companionBook
    ? (SUPERPROFILE_LINKS[companionBook.id] || "")
    : "";

  const spBtn = spUrl
    ? `<a href="${escapeAttr(spUrl)}" target="_blank" rel="noopener noreferrer" class="btn" style="background:#FFFFFF;color:#0B1F3A;border:2px solid #C9A227;font-weight:700;">${escapeAttr(SUPERPROFILE_BTN_LABEL)}</a>`
    : "";

  const companionHtml = companionBook
    ? `
        <div style="padding: 28px; border-radius: var(--radius-xl); background: linear-gradient(135deg, #0F1B33, #16264A); color: #FFFFFF; border: 2px solid var(--color-accent); box-shadow: var(--shadow-lg); margin-top: 40px;">
          <span class="badge badge-accent" style="margin-bottom: 12px;">Recommended Companion eBook</span>

          <h3 style="font-size: 20px; color: #FFFFFF; margin-bottom: 8px;">
            ${escapeAttr(companionBook.title)}
          </h3>

          <p style="font-size: 13px; color: #CBD5E1; margin-bottom: 16px; line-height: 1.6;">
            ${escapeAttr(companionBook.transformation || "")}
          </p>

          <div style="display: flex; flex-wrap: wrap; gap: 12px; align-items: center;">

            <a href="${escapeAttr(applyLinkFixes(companionBook.amazonUrl || ""))}"
               target="_blank"
               rel="noopener noreferrer"
               class="btn btn-accent">
               Buy on Amazon KDP
            </a>

            ${spBtn}

            <a href="${SITE_URL}/#book/${escapeAttr(companionBook.slug)}"
               class="btn btn-secondary"
               style="background: rgba(255,255,255,0.1); color: #FFFFFF; border-color: rgba(255,255,255,0.2);">
               Explore Book Overview
            </a>

          </div>
        </div>`
    : "";

  return `<!doctype html>
<html lang="en" data-theme="light">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />

    <title>${escapeAttr(article.title)} | ZeroErrorEnglishPro</title>

    <meta name="description" content="${escapeAttr(article.description)}" />

    <link rel="canonical" href="${escapeAttr(canonical)}" />

    <meta property="og:title" content="${escapeAttr(article.title)}" />
    <meta property="og:description" content="${escapeAttr(article.description)}" />
    <meta property="og:type" content="article" />
    <meta property="og:url" content="${escapeAttr(canonical)}" />

    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeAttr(article.title)}" />
    <meta name="twitter:description" content="${escapeAttr(article.description)}" />

    ${GA_SNIPPET}

    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>

    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Manrope:wght@600;700;800&display=swap" rel="stylesheet">

    <link rel="stylesheet" href="${SITE_URL}/style.css" />

    <style>
      .post-body a[href^="#post/"]:not(.btn),
      .post-body a[href*="/ZeroErrorEnglishPro/blog/"]:not(.btn),
      .post-body a[href*="#book/"]:not(.btn) {
        color:#1D4ED8 !important;
        font-weight:600;
        text-decoration:underline !important;
        text-decoration-thickness:1.5px;
        text-underline-offset:3px;
      }

      .post-body a[href^="#post/"]:not(.btn):hover,
      .post-body a[href*="/ZeroErrorEnglishPro/blog/"]:not(.btn):hover,
      .post-body a[href*="#book/"]:not(.btn):hover {
        color:#B45309 !important;
      }

      html.dark .post-body a[href^="#post/"]:not(.btn),
      html.dark .post-body a[href*="/ZeroErrorEnglishPro/blog/"]:not(.btn),
      html.dark .post-body a[href*="#book/"]:not(.btn) {
        color:#7DB3FF !important;
      }

      html.dark .post-body a[href^="#post/"]:not(.btn):hover,
      html.dark .post-body a[href*="/ZeroErrorEnglishPro/blog/"]:not(.btn):hover,
      html.dark .post-body a[href*="#book/"]:not(.btn):hover {
        color:#F5C542 !important;
      }
    </style>
  </head>

  <body>

    <header class="site-header">
      <div class="container">
        <div class="nav-container">

          <a href="${SITE_URL}/" class="brand-logo">

            <div class="logo-badge">ZE</div>

            <div>
              <div class="brand-text">
                <span>ZeroError<span class="brand-highlight">English</span></span>
                <span class="brand-pro-tag">Pro</span>
              </div>

              <div class="brand-subtitle">
                Competitive Exam Grammar Series
              </div>
            </div>

          </a>

        </div>
      </div>
    </header>

    <article class="container section" style="max-width: 860px;">

      <div style="margin-bottom: 24px;">
        <a href="${SITE_URL}/#blog"
           style="font-size: 13px; color: var(--color-primary); font-weight: 700;">
          &larr; Back to all articles
        </a>
      </div>

      <div style="margin-bottom: 20px;">

        <span class="badge badge-primary" style="margin-right: 8px;">
          ${escapeAttr(article.category)}
        </span>

        <span class="badge badge-accent">
          ${escapeAttr(article.readingTime)}
        </span>

      </div>

      <h1 style="font-size: clamp(28px, 4vw, 42px); margin-bottom: 20px;">
        ${escapeAttr(article.title)}
      </h1>

      <p style="font-size: 16px; color: var(--text-secondary); margin-bottom: 28px; line-height: 1.65;">
        ${escapeAttr(article.description)}
      </p>

      <div style="padding: 16px 20px; border-radius: var(--radius-lg); background-color: var(--color-primary-subtle); border: 1px solid var(--color-primary-border); margin-bottom: 36px;">

        <div style="font-size: 11px; font-weight: 800; text-transform: uppercase; color: var(--color-primary); margin-bottom: 4px;">
          Core Governing Rule Formula:
        </div>

        <div style="font-family: monospace; font-size: 14px; font-weight: 700; color: var(--color-primary);">
          ${escapeAttr(article.formula || "")}
        </div>

      </div>

      <div class="post-body" style="font-size: 15px; line-height: 1.75; color: var(--text-primary); margin-bottom: 48px;">
        ${bodyHtml}
      </div>

      ${companionHtml}

    </article>

    <footer class="container section" style="text-align:center; font-size: 13px; color: var(--text-secondary);">

      <a href="${SITE_URL}/">ZeroErrorEnglishPro</a>
      — English Grammar Made Exam-Ready

    </footer>

  </body>
</html>
`;
}

// ---- 11. Generate static HTML pages ----

const blogDir = path.join(ROOT, "blog");

fs.mkdirSync(blogDir, { recursive: true });

for (const article of ARTICLES) {
  const dir = path.join(blogDir, article.slug);

  fs.mkdirSync(dir, { recursive: true });

  fs.writeFileSync(
    path.join(dir, "index.html"),
    renderPage(article),
    "utf8"
  );

  console.log(
    "Generated:",
    `blog/${article.slug}/index.html`
  );
}

// ---- 12. Regenerate sitemap.xml ----

const urls = [
  {
    loc: `${SITE_URL}/`,
    priority: "1.0",
    changefreq: "weekly"
  },

  {
    loc: `${SITE_URL}/#blog`,
    priority: "0.9",
    changefreq: "weekly"
  },

  {
    loc: `${SITE_URL}/#books`,
    priority: "0.8",
    changefreq: "monthly"
  },

  ...ARTICLES.map(a => ({
    loc: `${SITE_URL}/blog/${a.slug}/`,
    priority: "0.8",
    changefreq: "monthly"
  }))
];

const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(u => `  <url>
    <loc>${u.loc}</loc>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`)
  .join("\n")}
</urlset>
`;

fs.writeFileSync(
  path.join(ROOT, "sitemap.xml"),
  sitemapXml,
  "utf8"
);

console.log(
  "Regenerated sitemap.xml with",
  urls.length,
  "URLs"
);

// ---- 13. Ensure GitHub Pages doesn't run Jekyll ----

fs.writeFileSync(
  path.join(ROOT, ".nojekyll"),
  "",
  "utf8"
);

console.log("Ensured: .nojekyll");

// ---- 14. Final summary ----

console.log("\n======================================");
console.log("STATIC BLOG BUILD COMPLETED");
console.log("======================================");

console.log("India date:", getIndiaDate());
console.log("Legacy articles:", LEGACY_ARTICLES.length);
console.log("CMS articles published:", CMS_ARTICLES.length);
console.log("Books:", BOOKS.length);
console.log("Total article pages:", ARTICLES.length);

console.log(
  "\nDone. Blog pages are available at /blog/<slug>/"
);
