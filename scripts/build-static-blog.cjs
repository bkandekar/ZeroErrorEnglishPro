
/**
 * ZEROERROR ENGLISH PRO
 * Static Blog Builder
 *
 * Sources:
 * 1. Legacy articles from script.js
 * 2. Markdown articles from content/posts/
 *
 * Output:
 * blog/<slug>/index.html
 *
 * Publishing:
 * - draft: never published
 * - scheduled: published on/after publishDate
 * - published: published on/after publishDate
 *
 * Timezone: Asia/Kolkata
 *
 * Required packages:
 * gray-matter
 * markdown-it
 *
 * Run:
 * node scripts/build-static-blog.cjs
 */

"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const matter = require("gray-matter");
const MarkdownIt = require("markdown-it");

// ==================================================
// 1. CONFIGURATION
// ==================================================

const ROOT = path.resolve(__dirname, "..");

const SITE_URL =
  "https://bkandekar.github.io/ZeroErrorEnglishPro";

const POSTS_DIR = path.join(ROOT, "content", "posts");
const BLOG_DIR = path.join(ROOT, "blog");

const LINK_FIXES = [
  [
    "https://amzn.to/4irsiSu",
    "https://amzn.to/4yXLKMo"
  ]
];

const md = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: true
});

// ==================================================
// 2. GENERAL HELPERS
// ==================================================

function readFile(filePath) {
  return fs.readFileSync(filePath, "utf8");
}

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), {
    recursive: true
  });

  fs.writeFileSync(filePath, content, "utf8");
}

function escapeAttr(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function applyLinkFixes(value) {
  let output = String(value ?? "");

  for (const [oldLink, newLink] of LINK_FIXES) {
    output = output.split(oldLink).join(newLink);
  }

  return output;
}

// ==================================================
// 3. GOOGLE ANALYTICS
// ==================================================

let GA_ID = "";

try {
  const indexPath = path.join(ROOT, "index.html");
  const indexHtml = readFile(indexPath);

  const match = indexHtml.match(
    /googletagmanager\.com\/gtag\/js\?id=(G-[A-Z0-9]+)/
  );

  if (match) {
    GA_ID = match[1];
  }
} catch (error) {
  console.warn(
    "WARNING: Could not read index.html:",
    error.message
  );
}

const GA_SNIPPET = GA_ID
  ? `
<script async src="https://www.googletagmanager.com/gtag/js?id=${GA_ID}"></script>
<script>
window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', '${GA_ID}');
</script>`
  : "";

console.log(
  GA_ID
    ? `GA4 ID found: ${GA_ID}`
    : "WARNING: GA4 ID not found."
);

// ==================================================
// 4. READ LEGACY DATA FROM script.js
// ==================================================

const scriptPath = path.join(ROOT, "script.js");
const scriptSrc = readFile(scriptPath);

// Skip quoted JavaScript strings.

function skipString(src, index) {
  const quote = src[index];
  index++;

  while (index < src.length) {
    if (src[index] === "\\") {
      index += 2;
      continue;
    }

    if (src[index] === quote) {
      return index + 1;
    }

    index++;
  }

  return index;
}

// Skip template literals.

function skipTemplate(src, index) {
  index++;

  while (index < src.length) {
    const char = src[index];

    if (char === "\\") {
      index += 2;
      continue;
    }

    if (char === "`") {
      return index + 1;
    }

    if (char === "$" && src[index + 1] === "{") {
      index = skipExpression(src, index + 2);
      continue;
    }

    index++;
  }

  return index;
}

// Skip template literal expressions.

function skipExpression(src, index) {
  let depth = 1;

  while (index < src.length) {
    const char = src[index];

    if (char === "'" || char === '"') {
      index = skipString(src, index);
      continue;
    }

    if (char === "`") {
      index = skipTemplate(src, index);
      continue;
    }

    if (char === "{") {
      depth++;
    } else if (char === "}") {
      depth--;

      if (depth === 0) {
        return index + 1;
      }
    }

    index++;
  }

  return index;
}

// Find the closing bracket of an array.

function findArrayEnd(src, start) {
  let depth = 0;
  let index = start;

  while (index < src.length) {
    const char = src[index];
    const next = src[index + 1];

    // Single-line comment.
    if (char === "/" && next === "/") {
      const end = src.indexOf("\n", index);
      index = end === -1 ? src.length : end;
      continue;
    }

    // Multi-line comment.
    if (char === "/" && next === "*") {
      const end = src.indexOf("*/", index + 2);
      index = end === -1 ? src.length : end + 2;
      continue;
    }

    if (char === "'" || char === '"') {
      index = skipString(src, index);
      continue;
    }

    if (char === "`") {
      index = skipTemplate(src, index);
      continue;
    }

    if (char === "[") {
      depth++;
    } else if (char === "]") {
      depth--;

      if (depth === 0) {
        return index + 1;
      }
    }

    index++;
  }

  return -1;
}

// Extract an array from script.js.

function extractArray(variableName, source) {
  const marker = `const ${variableName} = [`;
  const markerIndex = source.indexOf(marker);

  if (markerIndex === -1) {
    throw new Error(
      `Could not find ${variableName} in script.js`
    );
  }

  const arrayStart = markerIndex + marker.length - 1;
  const arrayEnd = findArrayEnd(source, arrayStart);

  if (arrayEnd === -1) {
    throw new Error(
      `Could not find the end of ${variableName}`
    );
  }

  const arrayText = source.slice(arrayStart, arrayEnd);

  const startLine =
    source.slice(0, arrayStart).split("\n").length - 1;

  try {
    const compiled = new vm.Script(
      `(${arrayText})`,
      {
        filename: "script.js",
        lineOffset: startLine
      }
    );

    return compiled.runInNewContext({});
  } catch (error) {
    console.error(
      `Error reading ${variableName}:`,
      error.message
    );

    const match = /script\.js:(\d+)/.exec(
      String(error.stack || "")
    );

    if (match) {
      const lineNumber = Number(match[1]);
      const lines = source.split("\n");

      console.error(`Problem near line ${lineNumber}:`);

      for (
        let line = Math.max(1, lineNumber - 3);
        line <= Math.min(lines.length, lineNumber + 3);
        line++
      ) {
        console.error(
          `${line === lineNumber ? ">>" : "  "} ${line}: ${lines[line - 1]}`
        );
      }
    }

    throw error;
  }
}

// Load existing articles and books.

const LEGACY_ARTICLES = extractArray(
  "ARTICLES",
  scriptSrc
);

const BOOKS = extractArray(
  "BOOKS",
  scriptSrc
);

console.log(
  `Legacy articles: ${LEGACY_ARTICLES.length}`
);

console.log(
  `Books loaded: ${BOOKS.length}`
);

// ==================================================
// 5. SUPERPROFILE LINKS
// ==================================================

let SUPERPROFILE_LINKS = {};

let SUPERPROFILE_BTN_LABEL =
  "Buy Direct on SuperProfile";

try {
  const linkMatch = scriptSrc.match(
    /const SUPERPROFILE_LINKS = (\{[\s\S]*?\n\});/
  );

  if (linkMatch) {
    SUPERPROFILE_LINKS = new vm.Script(
      `(${linkMatch[1]})`
    ).runInNewContext({});
  }

  const labelMatch = scriptSrc.match(
    /const SUPERPROFILE_BTN_LABEL = "([^"]*)";/
  );

  if (labelMatch) {
    SUPERPROFILE_BTN_LABEL = labelMatch[1];
  }
} catch (error) {
  console.warn(
    "WARNING: Could not read SuperProfile links:",
    error.message
  );
}

console.log(
  "SuperProfile links:",
  Object.keys(SUPERPROFILE_LINKS).length
);

// ==================================================
// 6. INDIA DATE AND VALIDATION
// ==================================================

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

function getIndiaTime() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date());

  const values = {};

  for (const part of parts) {
    if (part.type !== "literal") {
      values[part.type] = part.value;
    }
  }

  return `${values.hour}:${values.minute}`;
}

function normalizeDate(value) {
  if (
    value instanceof Date &&
    !Number.isNaN(value.getTime())
  ) {
    return value.toISOString().slice(0, 10);
  }

  return String(value || "").trim().slice(0, 10);
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00Z`);

  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

// Navy/Gold design for Markdown posts. It travels with the post body,
// so it works on the static page and inside the website blog view.
const MD_STYLE = `<style>
.md-post h2{color:#0B1F3A;border-bottom:3px solid #C9A227;padding-bottom:4px;margin:34px 0 14px}
.md-post h3{color:#0B1F3A;margin:22px 0 10px}
.md-post p,.md-post ul,.md-post ol{margin:0 0 16px}
.md-post ul,.md-post ol{padding-left:22px}
.md-post ul{list-style:disc}
.md-post ol{list-style:decimal}
.md-post img{max-width:100%;height:auto;border-radius:8px}
.md-post table{display:block;overflow-x:auto;border-collapse:collapse;margin:16px 0}
.md-post th{background:#0B1F3A;color:#fff;text-align:left}
.md-post th,.md-post td{border:1px solid #d9d4c0;padding:8px 12px;vertical-align:top}
.md-post blockquote{border-left:5px solid #C9A227;background:rgba(201,162,39,.10);margin:16px 0;padding:12px 16px;border-radius:4px}
.md-post blockquote p{margin:0}
html.dark .md-post h2,html.dark .md-post h3{color:#F5C542}
</style>`;

// ==================================================
// 7. LOAD CMS MARKDOWN ARTICLES
// ==================================================

function loadCmsArticles() {
  if (!fs.existsSync(POSTS_DIR)) {
    console.log(
      "CMS posts folder not found. Using legacy articles only."
    );

    return [];
  }

  const today = getIndiaDate();
  const nowTime = getIndiaTime();

  const files = fs.readdirSync(POSTS_DIR)
    .filter(file => file.toLowerCase().endsWith(".md"))
    .sort();

  const articles = [];
  const cmsSlugs = new Set();

  console.log("India publication date:", today);
  console.log("CMS Markdown files:", files.length);

  for (const file of files) {
    const fullPath = path.join(POSTS_DIR, file);

    const parsed = matter(readFile(fullPath));
    const data = parsed.data || {};

    const slug = String(data.slug || "")
      .trim()
      .toLowerCase();

    const status = String(data.status || "")
      .trim()
      .toLowerCase();

    const publishDate = normalizeDate(data.publishDate);

    // Validate slug.
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      throw new Error(
        `Invalid or missing slug in ${file}`
      );
    }

    // Check duplicate CMS slugs.
    if (cmsSlugs.has(slug)) {
      throw new Error(
        `Duplicate CMS slug: ${slug}`
      );
    }

    cmsSlugs.add(slug);

    // Validate required fields.
    if (!data.title || !data.description) {
      throw new Error(
        `Missing title or description in ${file}`
      );
    }

    if (!data.publishDate || !isValidDate(publishDate)) {
      throw new Error(
        `Invalid publishDate in ${file}`
      );
    }

    // Validate status.
    if (!["draft", "scheduled", "published"].includes(status)) {
      throw new Error(
        `Invalid status in ${file}`
      );
    }

    // Determine publication eligibility.
    const rawTime = String(data.publishTime || "").trim();
    const publishTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(rawTime)
      ? rawTime
      : "00:00";

    const isDue =
      status !== "draft" &&
      (publishDate < today ||
        (publishDate === today && publishTime <= nowTime));

    if (!isDue) {
      console.log(
        `Waiting: ${slug} | ${status} | ${publishDate}`
      );

      continue;
    }

    // Validate companion book ID.
    const bookId = Number(data.bookId || 0);

    if (!Number.isFinite(bookId) || bookId < 0) {
      throw new Error(
        `Invalid bookId in ${file}`
      );
    }

    articles.push({
      slug,
      title: String(data.title),
      description: String(data.description),
      category: String(
        data.category || "English Grammar"
      ),
      publishDate,
      publishTime,
      readingTime: String(
        data.readingTime || "5 min read"
      ),
      difficulty: String(
        data.difficulty || "Intermediate"
      ),
      bookId,
      formula: String(data.formula || ""),
      body:
        MD_STYLE +
        `<div class="md-post">${md.render(parsed.content || "")}</div>`
    });

    console.log(
      `READY TO PUBLISH: ${slug} | ${publishDate}`
    );
  }

  return articles;
}

const CMS_ARTICLES = loadCmsArticles();

// ==================================================
// 8. COMBINE ARTICLES AND CHECK DUPLICATES
// ==================================================

const legacySlugs = new Set(
  LEGACY_ARTICLES.map(article => article.slug)
);

for (const article of CMS_ARTICLES) {
  if (legacySlugs.has(article.slug)) {
    throw new Error(
      `Duplicate slug in legacy and CMS: ${article.slug}`
    );
  }
}

const ARTICLES = [
  ...LEGACY_ARTICLES,
  ...CMS_ARTICLES
];

console.log(
  `Total articles: ${ARTICLES.length}`
);

// ==================================================
// 9. RENDER ARTICLE PAGE
// ==================================================

function renderPage(article) {
  const companionBook = BOOKS.find(
    book => book.id === article.bookId
  );

  const canonical =
    `${SITE_URL}/blog/${article.slug}/`;

  const bodyHtml = applyLinkFixes(article.body);

  const spUrl = companionBook
    ? SUPERPROFILE_LINKS[companionBook.id] || ""
    : "";

  const spButton = spUrl
    ? `
      <a href="${escapeAttr(spUrl)}"
         target="_blank"
         rel="noopener noreferrer"
         class="btn"
         style="background:#FFFFFF;color:#0B1F3A;border:2px solid #C9A227;font-weight:700;">
        ${escapeAttr(SUPERPROFILE_BTN_LABEL)}
      </a>`
    : "";

  const companionHtml = companionBook
    ? `
      <div style="padding:28px;border-radius:var(--radius-xl);background:linear-gradient(135deg,#0F1B33,#16264A);color:#FFFFFF;border:2px solid var(--color-accent);box-shadow:var(--shadow-lg);margin-top:40px;">

        <span class="badge badge-accent" style="margin-bottom:12px;">
          Recommended Companion eBook
        </span>

        <h3 style="font-size:20px;color:#FFFFFF;margin-bottom:8px;">
          ${escapeAttr(companionBook.title)}
        </h3>

        <p style="font-size:13px;color:#CBD5E1;margin-bottom:16px;line-height:1.6;">
          ${escapeAttr(companionBook.transformation || "")}
        </p>

        <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;">

          <a href="${escapeAttr(applyLinkFixes(companionBook.amazonUrl || ""))}"
             target="_blank"
             rel="noopener noreferrer"
             class="btn btn-accent">
            Buy on Amazon KDP
          </a>

          ${spButton}

          <a href="${SITE_URL}/#book/${escapeAttr(companionBook.slug)}"
             class="btn btn-secondary"
             style="background:rgba(255,255,255,0.1);color:#FFFFFF;border-color:rgba(255,255,255,0.2);">
            Explore Book Overview
          </a>

        </div>
      </div>`
    : "";

  // Social share image and Article structured data.
  const imageMatch = bodyHtml.match(/<img[^>]+src="(https:[^"]+)"/);
  const image = imageMatch ? imageMatch[1] : "";

  const jsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.title,
    description: article.description,
    datePublished: article.publishDate || undefined,
    image: image || undefined,
    author: { "@type": "Person", name: "Balu Kandekar" },
    mainEntityOfPage: canonical
  }).replace(/</g, "\\u003c");

  const imageMeta = image
    ? `<meta property="og:image" content="${image}" />
  <meta name="twitter:image" content="${image}" />`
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

  ${imageMeta}

  <script type="application/ld+json">${jsonLd}</script>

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

  <article class="container section" style="max-width:860px;">

    <div style="margin-bottom:24px;">
      <a href="${SITE_URL}/#blog"
         style="font-size:13px;color:var(--color-primary);font-weight:700;">
        &larr; Back to all articles
      </a>
    </div>

    <div style="margin-bottom:20px;">

      <span class="badge badge-primary" style="margin-right:8px;">
        ${escapeAttr(article.category)}
      </span>

      <span class="badge badge-accent">
        ${escapeAttr(article.readingTime)}
      </span>

    </div>

    <h1 style="font-size:clamp(28px,4vw,42px);margin-bottom:20px;">
      ${escapeAttr(article.title)}
    </h1>

    <p style="font-size:16px;color:var(--text-secondary);margin-bottom:28px;line-height:1.65;">
      ${escapeAttr(article.description)}
    </p>

    <div style="padding:16px 20px;border-radius:var(--radius-lg);background-color:var(--color-primary-subtle);border:1px solid var(--color-primary-border);margin-bottom:36px;">

      <div style="font-size:11px;font-weight:800;text-transform:uppercase;color:var(--color-primary);margin-bottom:4px;">
        Core Governing Rule Formula:
      </div>

      <div style="font-family:monospace;font-size:14px;font-weight:700;color:var(--color-primary);">
        ${escapeAttr(article.formula || "")}
      </div>

    </div>

    <div class="post-body" style="font-size:15px;line-height:1.75;color:var(--text-primary);margin-bottom:48px;">
      ${bodyHtml}
    </div>

    ${companionHtml}

  </article>

  <footer class="container section" style="text-align:center;font-size:13px;color:var(--text-secondary);">

    <a href="${SITE_URL}/">ZeroErrorEnglishPro</a>
    — English Grammar Made Exam-Ready

  </footer>

</body>
</html>`;
}

// ==================================================
// 10. GENERATE STATIC HTML PAGES
// ==================================================

fs.mkdirSync(BLOG_DIR, {
  recursive: true
});

for (const article of ARTICLES) {
  const outputPath = path.join(
    BLOG_DIR,
    article.slug,
    "index.html"
  );

  writeFile(
    outputPath,
    renderPage(article)
  );

  console.log(
    `Generated: blog/${article.slug}/index.html`
  );
}

// ==================================================
// 11. GENERATE SITEMAP
// ==================================================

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

  ...ARTICLES.map(article => ({
    loc: `${SITE_URL}/blog/${article.slug}/`,
    priority: "0.8",
    changefreq: "monthly"
  }))
];

const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(url => `  <url>
    <loc>${url.loc}</loc>
    <changefreq>${url.changefreq}</changefreq>
    <priority>${url.priority}</priority>
  </url>`).join("\n")}
</urlset>
`;

writeFile(
  path.join(ROOT, "sitemap.xml"),
  sitemapXml
);

console.log(
  `Sitemap generated: ${urls.length} URLs`
);

// ==================================================
// 11B. SHOW MARKDOWN POSTS IN THE WEBSITE BLOG LIST
// script.js reads window.ZEE_EXTRA and adds these posts.
// ==================================================

writeFile(
  path.join(ROOT, "cms-posts.js"),
  "// Auto-generated. Do not edit.\n" +
  "window.ZEE_EXTRA = (window.ZEE_EXTRA || []).concat(" +
  JSON.stringify(
    CMS_ARTICLES.map(({ publishTime, ...article }) => ({
      ...article,
      // Exact IST moment, so visitors in every country see the post
      // at the same instant (no wait for their own midnight).
      publishDate: `${article.publishDate}T${publishTime}:00+05:30`
    })),
    null,
    2
  ) +
  ");\n"
);

console.log(`cms-posts.js: ${CMS_ARTICLES.length} posts`);

// ==================================================
// 12. GITHUB PAGES CONFIGURATION
// ==================================================

writeFile(
  path.join(ROOT, ".nojekyll"),
  ""
);

console.log(".nojekyll ensured.");

// ==================================================
// 13. FINAL BUILD SUMMARY
// ==================================================

console.log("\n====================================");
console.log("STATIC BLOG BUILD COMPLETED");
console.log("====================================");

console.log("India date:", getIndiaDate());

console.log(
  "Legacy articles:",
  LEGACY_ARTICLES.length
);

console.log(
  "CMS articles published:",
  CMS_ARTICLES.length
);

console.log(
  "Books:",
  BOOKS.length
);

console.log(
  "Total article pages:",
  ARTICLES.length
);

console.log("\nDone. Blog pages:");
console.log(`${SITE_URL}/blog/<slug>/`);

