/* Client enhancements: theme toggle, nav, copy buttons, TOC, FAQ accordions, SW. */
(function () {
  "use strict";

  /* -------------------------------------------------------- Theme toggle */
  /* The scheme itself is already resolved by the inline <head> script, which
     runs before first paint. This only wires the control: flip the attribute,
     remember the choice, and keep the button's accessible name describing the
     scheme the next click would move to. */
  function initTheme() {
    var btn = document.querySelector("[data-theme-toggle]");
    if (!btn) return;
    var root = document.documentElement;

    function label() {
      var dark = root.getAttribute("data-theme") === "dark";
      btn.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
      btn.setAttribute("title", dark ? "Switch to light theme" : "Switch to dark theme");
    }

    label();
    btn.addEventListener("click", function () {
      var next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      try { localStorage.setItem("theme", next); } catch (e) { /* private mode */ }
      label();
    });

    // Follow the OS while the reader has not expressed a preference of their own.
    if (window.matchMedia) {
      var mq = window.matchMedia("(prefers-color-scheme: dark)");
      var onChange = function (e) {
        var stored;
        try { stored = localStorage.getItem("theme"); } catch (err) { stored = null; }
        if (stored === "light" || stored === "dark") return;
        root.setAttribute("data-theme", e.matches ? "dark" : "light");
        label();
      };
      if (mq.addEventListener) mq.addEventListener("change", onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
  }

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
      // markdown-it-anchor prefixes the heading with a "#" permalink, so the
      // raw textContent reads "# FAQ" — strip it before matching, exactly as
      // the TOC builder below does.
      var heading = h2.textContent.replace(/^#\s*/, "").trim();
      if (!/^(faq|frequently asked questions)\b/i.test(heading)) return;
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
        // The question goes in ONE element. A summary laid out with
        // space-between treats every child as a flex item, so a bare
        // innerHTML copy sends any inline <code> or <em> to its own line.
        var label = document.createElement("span");
        label.className = "faq-question";
        label.innerHTML = g.question.innerHTML;
        // A <summary> is itself a control, so a permalink anchor inside it is a
        // nested interactive element. Drop every link the heading carried.
        label.querySelectorAll("a").forEach(function (a) { a.remove(); });
        summary.appendChild(label);
        details.appendChild(summary);
        var body = document.createElement("div");
        body.className = "faq-body";
        g.body.forEach(function (el) { body.appendChild(el); });
        details.appendChild(body);
        g.question.replaceWith(details);
      });
    });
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
    initTheme();
    initNav();
    initFAQ();       // run before TOC so converted nodes aren't double-counted
    initCopyButtons();
    initTOC();
    initSW();
  });
})();
