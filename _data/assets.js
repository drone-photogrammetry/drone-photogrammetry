"use strict";

/*
 * Content-hash first-party (and locally precached vendor) assets so their URLs
 * change when the file changes. The base template appends ?v=<hash> to each
 * asset URL, which lets the service worker's stale-while-revalidate cache pick
 * up new bytes immediately after a deploy instead of serving stale CSS/JS.
 *
 * Each value is a 10-char slice of the sha1 of the file's contents. CSS files
 * are hashed together with any local @import partials they pull in, so editing
 * a partial also busts the parent stylesheet's cache key.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = __dirname; // _data/
const PROJECT_ROOT = path.resolve(ROOT, "..");

function readIfExists(absPath) {
  try {
    return fs.readFileSync(absPath, "utf8");
  } catch (_) {
    return null;
  }
}

// Collect the combined bytes of a CSS file plus any local (relative) @import
// partials it references, recursively. Remote/absolute imports are ignored.
function collectCss(absPath, seen) {
  seen = seen || new Set();
  const resolved = path.resolve(absPath);
  if (seen.has(resolved)) return "";
  seen.add(resolved);

  const src = readIfExists(resolved);
  if (src == null) return "";

  let combined = src;
  const importRe = /@import\s+(?:url\(\s*)?["']?([^"')]+)["']?\s*\)?/g;
  let m;
  while ((m = importRe.exec(src)) !== null) {
    const ref = m[1].trim();
    if (/^(?:https?:)?\/\//.test(ref) || ref.startsWith("data:")) continue; // remote
    const importPath = path.resolve(path.dirname(resolved), ref);
    combined += "\n" + collectCss(importPath, seen);
  }
  return combined;
}

function hashContent(content) {
  return crypto.createHash("sha1").update(content).digest("hex").slice(0, 10);
}

function hashFile(relPath) {
  const abs = path.resolve(PROJECT_ROOT, relPath);
  const isCss = abs.toLowerCase().endsWith(".css");
  const content = isCss ? collectCss(abs) : readIfExists(abs);
  if (!content) return "0000000000";
  return hashContent(content);
}

module.exports = {
  // First-party assets.
  css: hashFile("assets/css/styles.css"),
  js: hashFile("assets/js/app.js"),
  // Locally precached vendor stylesheet (served from our origin, in the SW shell).
  katex: hashFile("node_modules/katex/dist/katex.min.css"),
};
