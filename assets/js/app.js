/* Client enhancements: nav, copy buttons, TOC, FAQ accordions, mermaid, KaTeX, SW. */
(function () {
  "use strict";

  /* ---------------------------------------------------------- Mobile nav */
  function initNav() {
    var toggle = document.querySelector(".nav-toggle");
    var nav = document.getElementById("primary-nav");
    if (!toggle || !nav) return;
    toggle.addEventListener("click", function () {
      var open = nav.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
    nav.addEventListener("click", function (e) {
      if (e.target.closest("a")) {
        nav.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
      }
    });
  }

  /* --------------------------------------------------------- Copy buttons */
  function initCopyButtons() {
    document.querySelectorAll(".code-block").forEach(function (block) {
      var btn = block.querySelector(".copy-btn");
      var code = block.querySelector("code");
      if (!btn || !code) return;
      btn.addEventListener("click", function () {
        var text = code.innerText;
        var done = function () {
          btn.classList.add("is-copied");
          var prev = btn.textContent;
          btn.textContent = "Copied!";
          setTimeout(function () {
            btn.classList.remove("is-copied");
            btn.textContent = prev || "Copy";
          }, 1800);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(function () { fallbackCopy(text, done); });
        } else {
          fallbackCopy(text, done);
        }
      });
    });
  }

  function fallbackCopy(text, done) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "absolute";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); done(); } catch (e) { /* noop */ }
    document.body.removeChild(ta);
  }

  /* ------------------------------------------------------- On-this-page TOC */
  function initTOC() {
    var tocEl = document.querySelector("[data-toc]");
    var article = document.querySelector(".article-body");
    if (!tocEl || !article) return;
    var headings = article.querySelectorAll("h2[id], h3[id]");
    if (headings.length < 2) {
      var aside = tocEl.closest(".content-toc");
      if (aside) aside.style.display = "none";
      return;
    }
    var ul = document.createElement("ul");
    headings.forEach(function (h) {
      var li = document.createElement("li");
      var a = document.createElement("a");
      a.href = "#" + h.id;
      a.textContent = h.textContent.replace(/^#\s*/, "").trim();
      a.className = h.tagName === "H3" ? "lvl-3" : "lvl-2";
      li.appendChild(a);
      ul.appendChild(li);
    });
    tocEl.appendChild(ul);

    var links = tocEl.querySelectorAll("a");
    var byId = {};
    links.forEach(function (a) { byId[a.getAttribute("href").slice(1)] = a; });
    if ("IntersectionObserver" in window) {
      var current = null;
      var observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            if (current) current.classList.remove("is-active");
            current = byId[entry.target.id];
            if (current) current.classList.add("is-active");
          }
        });
      }, { rootMargin: "-15% 0px -75% 0px", threshold: 0 });
      headings.forEach(function (h) { observer.observe(h); });
    }
  }

  /* ---------------------------------------------------- FAQ → accordions */
  function initFAQ() {
    var article = document.querySelector(".article-body");
    if (!article) return;
    var heads = article.querySelectorAll("h2");
    heads.forEach(function (h2) {
      if (!/^(faq|frequently asked questions)\b/i.test(h2.textContent.trim())) return;
      var node = h2.nextElementSibling;
      var groups = [];
      var currentGroup = null;
      while (node && node.tagName !== "H2") {
        var next = node.nextElementSibling;
        if (node.tagName === "H3") {
          currentGroup = { question: node, body: [] };
          groups.push(currentGroup);
        } else if (currentGroup) {
          currentGroup.body.push(node);
        }
        node = next;
      }
      groups.forEach(function (g) {
        var details = document.createElement("details");
        details.className = "faq-accordion";
        var summary = document.createElement("summary");
        summary.innerHTML = g.question.innerHTML;
        details.appendChild(summary);
        var body = document.createElement("div");
        body.className = "faq-body";
        g.body.forEach(function (el) { body.appendChild(el); });
        details.appendChild(body);
        g.question.replaceWith(details);
      });
    });
  }

  /* --------------------------------------------------------------- Mermaid */
  function initMermaid() {
    if (!document.querySelector(".mermaid")) return;
    loadScript("/assets/vendor/mermaid.min.js", function () {
      if (!window.mermaid) return;
      window.mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: "base",
        fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
        themeVariables: {
          primaryColor: "#e4f5f9",
          primaryBorderColor: "#0e7490",
          primaryTextColor: "#16323d",
          lineColor: "#5f7682",
          secondaryColor: "#f3e9ff",
          tertiaryColor: "#f5f9fb",
        },
      });
      try { window.mermaid.run({ querySelector: ".mermaid" }); } catch (e) { /* noop */ }
    });
  }

  function loadScript(src, cb) {
    var s = document.createElement("script");
    s.src = src;
    s.defer = true;
    s.onload = cb;
    document.head.appendChild(s);
  }

  /* ------------------------------------------------------- Service worker */
  function initSW() {
    if (!("serviceWorker" in navigator)) return;
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("/sw.js").catch(function () { /* noop */ });
    });
  }

  function ready(fn) {
    if (document.readyState !== "loading") fn();
    else document.addEventListener("DOMContentLoaded", fn);
  }

  ready(function () {
    initNav();
    initFAQ();       // run before TOC so converted nodes aren't double-counted
    initCopyButtons();
    initTOC();
    initMermaid();
    initSW();
  });
})();
