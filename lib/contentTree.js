"use strict";

const fs = require("fs");
const path = require("path");

const CONTENT_DIR = path.join(__dirname, "..", "content");

/** Read the first level-1 heading ("# Title") from a markdown file. */
function readTitle(indexPath, fallback) {
  try {
    const src = fs.readFileSync(indexPath, "utf8");
    const lines = src.split(/\r?\n/);
    let inFence = false;
    for (const line of lines) {
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const m = line.match(/^#\s+(.+?)\s*$/);
      if (m) return m[1].trim();
    }
  } catch (_) {
    /* fall through to fallback */
  }
  return fallback;
}

/** Read the first non-empty paragraph (for meta descriptions). */
function readSummary(indexPath) {
  try {
    const src = fs.readFileSync(indexPath, "utf8");
    const lines = src.split(/\r?\n/);
    let inFence = false;
    let seenH1 = false;
    for (const line of lines) {
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (/^#\s+/.test(trimmed)) {
        seenH1 = true;
        continue;
      }
      if (/^#{2,}\s+/.test(trimmed)) continue;
      if (seenH1) {
        // Strip markdown link syntax and inline code/formatting for a clean description.
        let text = trimmed
          .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
          .replace(/[`*_]/g, "")
          .replace(/\s+/g, " ")
          .trim();
        return clampDescription(text);
      }
    }
  } catch (_) {
    /* ignore */
  }
  return "";
}

/**
 * Trim text to a search-engine-friendly length (~150-160 chars). Prefer ending
 * on a sentence boundary; otherwise cut on a word boundary and add an ellipsis.
 */
function clampDescription(text, max = 158) {
  if (text.length <= max) return text;
  const window = text.slice(0, max);
  const sentenceEnd = Math.max(
    window.lastIndexOf(". "),
    window.lastIndexOf("? "),
    window.lastIndexOf("! ")
  );
  if (sentenceEnd >= 110) return window.slice(0, sentenceEnd + 1).trim();
  const lastSpace = window.lastIndexOf(" ");
  return (lastSpace > 0 ? window.slice(0, lastSpace) : window).trim() + "…";
}

function titleize(slug) {
  return slug
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/** Recursively walk a content directory into a nested tree of pages. */
function walk(dir, urlBase) {
  const entries = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name));

  return entries.map((entry) => {
    const childDir = path.join(dir, entry.name);
    const url = `${urlBase}${entry.name}/`;
    const indexPath = path.join(childDir, "index.md");
    return {
      name: entry.name,
      url,
      title: readTitle(indexPath, titleize(entry.name)),
      summary: readSummary(indexPath),
      children: walk(childDir, url),
    };
  });
}

let _tree = null;
let _byUrl = null;

function build() {
  if (_tree) return { tree: _tree, byUrl: _byUrl };
  _tree = walk(CONTENT_DIR, "/");
  _byUrl = new Map();
  const flatten = (nodes, parentUrl) => {
    for (const node of nodes) {
      _byUrl.set(node.url, { ...node, parentUrl });
      flatten(node.children, node.url);
    }
  };
  flatten(_tree, "/");
  return { tree: _tree, byUrl: _byUrl };
}

function getTree() {
  return build().tree;
}

function titleOf(url) {
  const node = build().byUrl.get(url);
  return node ? node.title : null;
}

/** Ordered breadcrumb trail from Home to the given url (inclusive). */
function breadcrumbs(url) {
  const { byUrl } = build();
  const crumbs = [{ url: "/", title: "Home" }];
  const segments = url.split("/").filter(Boolean);
  let acc = "/";
  for (const seg of segments) {
    acc += `${seg}/`;
    const node = byUrl.get(acc);
    crumbs.push({ url: acc, title: node ? node.title : titleize(seg) });
  }
  return crumbs;
}

function childrenOf(url) {
  const node = build().byUrl.get(url);
  if (node) return node.children;
  // Root-level request
  if (url === "/") return getTree();
  return [];
}

function siblingsOf(url) {
  const node = build().byUrl.get(url);
  if (!node) return [];
  const parent = node.parentUrl === "/" ? getTree() : (build().byUrl.get(node.parentUrl)?.children ?? []);
  const list = Array.isArray(parent) ? parent : [];
  return list.filter((n) => n.url !== url);
}

function parentOf(url) {
  const node = build().byUrl.get(url);
  if (!node || node.parentUrl === "/") return null;
  return build().byUrl.get(node.parentUrl) || null;
}

module.exports = {
  CONTENT_DIR,
  getTree,
  titleOf,
  breadcrumbs,
  childrenOf,
  siblingsOf,
  parentOf,
  readTitle,
  readSummary,
};
