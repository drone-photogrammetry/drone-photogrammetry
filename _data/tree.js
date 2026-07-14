"use strict";

const { getTree } = require("../lib/contentTree");

// Nested content tree (sections → topics → sub-topics) for nav, footer, home, sidebar.
module.exports = () => getTree();
