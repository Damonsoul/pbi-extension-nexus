/*
 * Download link wiring for the static Pages site (light workbench theme).
 * Pages-hosted fixed-name assets are the primary path for users whose access
 * to GitHub is unreliable; GitHub Release links stay explicit alternatives.
 */
(function () {
  "use strict";

  var REPO = "Damonsoul/pbi-extension-nexus";
  var FILES = {
    full: "nexus-installer-latest.exe",
    lite: "nexus-installer-lite-latest.exe",
    sums: "SHA256SUMS.txt",
    stableSum: "nexus-installer-latest.sha256.txt"
  };

  function githubAsset(name) {
    return "https://github.com/" + REPO + "/releases/latest/download/" + name;
  }

  function configuredMirrorBase() {
    var config = window.NEXUS_DOWNLOAD_CONFIG || {};
    var base = String(config.mirrorBaseUrl || "").trim().replace(/\/+$/, "");
    // A mirror must be explicitly configured over HTTPS by the project owner.
    // Never fall back to it automatically and never accept a relative URL or
    // a javascript: URL.
    if (!/^https:\/\//i.test(base)) return "";
    return base;
  }

  function setHref(id, href) {
    var node = document.getElementById(id);
    if (node) node.setAttribute("href", href);
  }

  function showMirrorLinks(base) {
    var row = document.getElementById("download-mirror-row");
    if (!row || !base) return;
    setHref("download-mirror-full", base + "/" + FILES.full);
    setHref("download-mirror-lite", base + "/" + FILES.lite);
    row.hidden = false;
  }

  function copyText(text, statusNode) {
    var translated = function (key, fallback) {
      return window.NexusPagesI18n && window.NexusPagesI18n.t
        ? window.NexusPagesI18n.t(key)
        : fallback;
    };
    var done = function (ok) {
      if (statusNode) {
        statusNode.textContent = ok
          ? translated("dl.copy.ok", "Copied")
          : translated("dl.copy.fail", "Copy failed — right-click the link to copy it");
      }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
      return;
    }
    done(false);
  }

  function bindCopy(buttonId, linkId, statusId) {
    var button = document.getElementById(buttonId);
    var link = document.getElementById(linkId);
    var status = document.getElementById(statusId);
    if (!button || !link) return;
    button.addEventListener("click", function () {
      copyText(link.getAttribute("href") || "", status);
    });
  }

  function init() {
    // Local fixed-name assets fetched by the Pages workflow are the primary
    // path. GitHub latest/download URLs are explicit alternatives, not an
    // automatic failover.
    setHref("download-github-full", githubAsset(FILES.full));
    setHref("download-github-lite", githubAsset(FILES.lite));
    setHref("download-github-sums", githubAsset(FILES.sums));
    setHref("download-github-stable-sum", githubAsset(FILES.stableSum));
    showMirrorLinks(configuredMirrorBase());
    bindCopy("download-copy-full", "download-github-full", "download-copy-status");
    bindCopy("download-copy-lite", "download-github-lite", "download-copy-status");
  }

  window.NexusDownloads = { init: init, githubAsset: githubAsset };

  // CSP is script-src 'self', so boot from the local script, not an inline one.
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
