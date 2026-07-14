"use strict";

const path = require("path");
const { readTitle, readSummary } = require("../lib/contentTree");

// Directory data: applies to every markdown page under content/.
module.exports = {
  layout: "content.njk",
  tags: ["content"],
  eleventyComputed: {
    // Strip the leading /content segment so URLs mirror the content hierarchy.
    permalink: (data) => {
      const stem = data.page.filePathStem; // e.g. /content/foo/bar/index
      const url = stem.replace(/^\/content\//, "/").replace(/\/index$/, "/");
      return `${url}index.html`;
    },
    title: (data) => readTitle(data.page.inputPath, data.page.fileSlug),
    description: (data) => readSummary(data.page.inputPath) || undefined,
    // Top-level section slug (e.g. "ground-control-point-optimization-coordinate-sync").
    section: (data) => {
      const stem = data.page.filePathStem.replace(/^\/content\//, "");
      return stem.split("/")[0];
    },
  },
};
