"use strict";

const markdownIt = require("markdown-it");
const markdownItAnchor = require("markdown-it-anchor");
const markdownItTaskLists = require("markdown-it-task-lists");
const markdownItKatex = require("@vscode/markdown-it-katex").default;
const Prism = require("prismjs");
const loadLanguages = require("prismjs/components/index.js");

const {
  breadcrumbs,
  childrenOf,
  siblingsOf,
  parentOf,
  titleOf,
} = require("./lib/contentTree");

loadLanguages(["python", "bash", "json", "yaml"]);

const PRISM_ALIASES = { sh: "bash", shell: "bash", py: "python", yml: "yaml" };

module.exports = function (eleventyConfig) {
  /* ---------------------------------------------------------------- Markdown */
  const md = markdownIt({
    html: true,
    linkify: false, // never auto-create links (no external-link injection)
    typographer: true,
    breaks: false,
  });

  md.use(markdownItAnchor, {
    level: [2, 3, 4],
    permalink: markdownItAnchor.permalink.linkInsideHeader({
      symbol: "#",
      placement: "before",
      class: "heading-anchor",
      ariaHidden: true,
      // aria-hidden anchors must not be keyboard-focusable (WCAG aria-hidden-focus).
      renderAttrs: () => ({ tabindex: "-1" }),
    }),
    slugify: (s) =>
      s
        .trim()
        .toLowerCase()
        .replace(/[^\w\s-]/g, "")
        .replace(/\s+/g, "-"),
  });

  md.use(markdownItTaskLists, { enabled: true, label: true, lineNumber: false });

  // Server-side math: render $…$ (inline) and $$…$$ (display) to KaTeX HTML at
  // build time. Robust against markdown emphasis/escaping and avoids a flash of
  // raw markup before client JS would run.
  md.use(markdownItKatex, { throwOnError: false, errorColor: "#b5305f" });

  // Wrap every table so it can scroll horizontally on small screens.
  md.renderer.rules.table_open = () =>
    '<div class="table-wrap" tabindex="0" role="region" aria-label="Table">\n<table>\n';
  md.renderer.rules.table_close = () => "</table>\n</div>\n";

  // Custom fenced-code renderer: mermaid passthrough + Prism syntax highlighting.
  md.renderer.rules.fence = (tokens, idx) => {
    const token = tokens[idx];
    const info = (token.info || "").trim().split(/\s+/)[0].toLowerCase();
    const code = token.content;

    if (info === "mermaid") {
      return `<pre class="mermaid">${md.utils.escapeHtml(code)}</pre>\n`;
    }

    const lang = PRISM_ALIASES[info] || info;
    let highlighted;
    let langClass = lang || "text";
    if (lang && Prism.languages[lang]) {
      highlighted = Prism.highlight(code, Prism.languages[lang], lang);
    } else {
      highlighted = md.utils.escapeHtml(code);
    }
    return (
      `<div class="code-block" data-lang="${md.utils.escapeHtml(langClass)}">` +
      `<button class="copy-btn" type="button" aria-label="Copy code to clipboard">Copy</button>` +
      `<pre class="language-${langClass}" tabindex="0"><code class="language-${langClass}">${highlighted}</code></pre>` +
      `</div>\n`
    );
  };

  eleventyConfig.setLibrary("md", md);

  /* ----------------------------------------------------------------- Filters */
  eleventyConfig.addFilter("breadcrumbs", (url) => breadcrumbs(url));
  eleventyConfig.addFilter("childrenOf", (url) => childrenOf(url));
  eleventyConfig.addFilter("siblingsOf", (url) => siblingsOf(url));
  eleventyConfig.addFilter("parentOf", (url) => parentOf(url));
  eleventyConfig.addFilter("titleOf", (url) => titleOf(url));
  eleventyConfig.addFilter("absoluteUrl", (url, base) => {
    try {
      return new URL(url, base).toString();
    } catch (_) {
      return url;
    }
  });
  eleventyConfig.addFilter("isoDate", (d) => new Date(d).toISOString());
  eleventyConfig.addFilter("year", () => new Date().getFullYear());

  /* ------------------------------------------------------------- Collections */
  eleventyConfig.addCollection("contentPages", (api) =>
    api.getFilteredByTag("content").sort((a, b) => a.url.localeCompare(b.url))
  );

  /* -------------------------------------------------------------- Passthrough */
  eleventyConfig.addPassthroughCopy({ "assets/css": "assets/css" });
  eleventyConfig.addPassthroughCopy({ "assets/js": "assets/js" });
  eleventyConfig.addPassthroughCopy({ "assets/logo.svg": "assets/logo.svg" });
  eleventyConfig.addPassthroughCopy({ "assets/og-image.png": "assets/og-image.png" });
  eleventyConfig.addPassthroughCopy({ "assets/icons": "assets/icons" });
  // Serve a root /favicon.ico so the conventional browser auto-request resolves (no 404).
  eleventyConfig.addPassthroughCopy({ "assets/icons/favicon.ico": "favicon.ico" });
  eleventyConfig.addPassthroughCopy("sw.js");
  eleventyConfig.addPassthroughCopy("551657592317e41fcc5e2189ef973866.txt");
  // Vendored libraries (kept local — no external CDNs).
  eleventyConfig.addPassthroughCopy({
    "node_modules/mermaid/dist/mermaid.min.js": "assets/vendor/mermaid.min.js",
  });
  // KaTeX math is rendered server-side at build time; only its stylesheet and
  // web fonts are needed at runtime (no client KaTeX JS).
  eleventyConfig.addPassthroughCopy({
    "node_modules/katex/dist/katex.min.css": "assets/vendor/katex/katex.min.css",
  });
  eleventyConfig.addPassthroughCopy({
    "node_modules/katex/dist/fonts": "assets/vendor/katex/fonts",
  });

  /* ------------------------------------------------------------------ Ignores */
  eleventyConfig.ignores.add("node_modules/**");
  eleventyConfig.ignores.add("README.md");
  eleventyConfig.ignores.add("CLAUDE.md");
  eleventyConfig.ignores.add("BUILD_CHECKLIST.md");
  eleventyConfig.ignores.add("site_description_and_requirements.md");
  eleventyConfig.ignores.add("_plan/**");

  // Watch CSS/JS for the dev server.
  eleventyConfig.addWatchTarget("./assets/");

  return {
    dir: {
      input: ".",
      output: "_site",
      includes: "_includes",
      data: "_data",
    },
    markdownTemplateEngine: "njk",
    htmlTemplateEngine: "njk",
    templateFormats: ["md", "njk", "html"],
  };
};
