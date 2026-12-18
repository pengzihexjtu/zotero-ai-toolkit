/* global Zotero, document */
(function () {
  "use strict";

  const PREF_PREFIX = "extensions.pdfharvester.";
  const DEFAULT_SCIHUB_MIRRORS = "https://sci-hub.ee, https://sci-hub.se, https://sci-hub.st, https://sci-hub.ru";
  const DEFAULT_SOURCES = [
    "arxiv",
    "biorxiv",
    "unpaywall",
    "openalex",
    "semantic_scholar",
    "pmc",
    "europe_pmc",
    "crossref",
    "core",
    "doaj",
    "scihub",
    "landing_page",
    "custom_resolvers"
  ];

  const EXAMPLE_RULES = [
    {
      id: "institution-openurl",
      name: "机构 OpenURL / 自定义镜像示例",
      enabled: false,
      priority: 10,
      mode: "html_extract",
      urlTemplates: [
        "https://resolver.example.edu/openurl?rft_id=info:doi/{doi_encoded}"
      ],
      extractRegexes: [],
      headers: {}
    },
    {
      id: "custom-mirror-template",
      name: "自定义多镜像解析源模板（按需填入镜像域名并设 enabled: true）",
      enabled: false,
      priority: 20,
      mode: "html_extract",
      urlTemplates: [
        "https://mirror1.example.org/{doi}",
        "https://mirror2.example.org/{doi}"
      ],
      extractRegexes: [
        "(?:embed|iframe)[^>]+src=[\"']([^\"']+\\.pdf[^\"']*)[\"']"
      ],
      headers: {}
    }
  ];

  function getPref(key, fallback) {
    try {
      const val = Zotero.Prefs.get(PREF_PREFIX + key, true);
      return val === undefined ? fallback : val;
    } catch (_e) {
      return fallback;
    }
  }

  function setPref(key, val) {
    Zotero.Prefs.set(PREF_PREFIX + key, val, true);
  }

  function setStatus(msg, isError) {
    const el = document.getElementById("ph-status");
    if (!el) return;
    el.textContent = msg;
    el.style.color = isError ? "#dc2626" : "#16a34a";
  }

  function loadValues() {
    const autoFetchEl = document.getElementById("ph-autoFetchOnAdd");
    if (!autoFetchEl) return false;

    autoFetchEl.checked = Boolean(getPref("autoFetchOnAdd", false));
    document.getElementById("ph-skipIfHasPDF").checked = Boolean(getPref("skipIfHasPDF", true));
    document.getElementById("ph-renameAttachment").checked = Boolean(getPref("renameAttachment", true));
    document.getElementById("ph-maxConcurrency").value = Number(getPref("maxConcurrency", 3)) || 3;
    document.getElementById("ph-requestTimeoutMs").value = Number(getPref("requestTimeoutMs", 25000)) || 25000;
    document.getElementById("ph-unpaywallEmail").value = String(getPref("unpaywallEmail", "zotero-pdf-harvester@example.org") || "");
    document.getElementById("ph-coreApiKey").value = String(getPref("coreApiKey", "") || "");
    document.getElementById("ph-ezproxyPrefix").value = String(getPref("ezproxyPrefix", "") || "");
    document.getElementById("ph-scihubMirrors").value = String(
      getPref("scihubMirrors", DEFAULT_SCIHUB_MIRRORS) || DEFAULT_SCIHUB_MIRRORS
    );

    let enabled = DEFAULT_SOURCES;
    try {
      const parsed = JSON.parse(getPref("enabledSources", JSON.stringify(DEFAULT_SOURCES)));
      if (Array.isArray(parsed)) enabled = parsed;
    } catch (_e) {
      enabled = DEFAULT_SOURCES;
    }

    // 旧版本保存的来源列表不含 scihub：升级后首次打开设置时自动补入一次
    let scihubAutoAdded = false;
    try {
      scihubAutoAdded = Boolean(Zotero.Prefs.get(PREF_PREFIX + "scihubAutoAdded", true));
    } catch (_e) {
      scihubAutoAdded = false;
    }
    if (!scihubAutoAdded) {
      setPref("scihubAutoAdded", true);
      if (!enabled.includes("scihub")) {
        enabled = enabled.slice();
        const landingIdx = enabled.indexOf("landing_page");
        if (landingIdx >= 0) enabled.splice(landingIdx, 0, "scihub");
        else enabled.push("scihub");
        setPref("enabledSources", JSON.stringify(enabled));
      }
    }

    const enabledSet = new Set(enabled);
    document.querySelectorAll("#ph-sources-grid input[data-source]").forEach((cb) => {
      cb.checked = enabledSet.has(cb.getAttribute("data-source"));
    });

    let customText = String(getPref("customResolvers", "[]") || "[]");
    try {
      customText = JSON.stringify(JSON.parse(customText), null, 2);
    } catch (_e) {
      // keep raw
    }
    document.getElementById("ph-customResolvers").value = customText;
    return true;
  }

  function saveValues() {
    const rawCustom = document.getElementById("ph-customResolvers").value.trim() || "[]";
    let parsedCustom;
    try {
      parsedCustom = JSON.parse(rawCustom);
      if (!Array.isArray(parsedCustom)) {
        throw new Error("自定义解析源必须是 JSON 数组 [...]");
      }
    } catch (e) {
      setStatus(`自定义解析源 JSON 格式错误：${e.message}`, true);
      return;
    }

    setPref("autoFetchOnAdd", Boolean(document.getElementById("ph-autoFetchOnAdd").checked));
    setPref("skipIfHasPDF", Boolean(document.getElementById("ph-skipIfHasPDF").checked));
    setPref("renameAttachment", Boolean(document.getElementById("ph-renameAttachment").checked));
    setPref("maxConcurrency", Math.min(8, Math.max(1, Number(document.getElementById("ph-maxConcurrency").value) || 3)));
    setPref("requestTimeoutMs", Math.max(5000, Number(document.getElementById("ph-requestTimeoutMs").value) || 25000));
    setPref("unpaywallEmail", document.getElementById("ph-unpaywallEmail").value.trim());
    setPref("coreApiKey", document.getElementById("ph-coreApiKey").value.trim());
    setPref("ezproxyPrefix", document.getElementById("ph-ezproxyPrefix").value.trim());
    setPref(
      "scihubMirrors",
      document.getElementById("ph-scihubMirrors").value.trim() || DEFAULT_SCIHUB_MIRRORS
    );
    setPref("scihubAutoAdded", true);

    const enabledSources = [];
    document.querySelectorAll("#ph-sources-grid input[data-source]").forEach((cb) => {
      if (cb.checked) enabledSources.push(cb.getAttribute("data-source"));
    });
    setPref("enabledSources", JSON.stringify(enabledSources));
    setPref("customResolvers", JSON.stringify(parsedCustom));

    document.getElementById("ph-customResolvers").value = JSON.stringify(parsedCustom, null, 2);
    setStatus("设置已保存并立即生效！", false);
  }

  function bindEvents() {
    const saveBtn = document.getElementById("ph-btn-save");
    if (!saveBtn || saveBtn.dataset.bound === "1") return;
    saveBtn.dataset.bound = "1";

    saveBtn.addEventListener("click", saveValues);

    document.getElementById("ph-btn-example").addEventListener("click", () => {
      const textarea = document.getElementById("ph-customResolvers");
      let current = [];
      try {
        const parsed = JSON.parse(textarea.value.trim() || "[]");
        if (Array.isArray(parsed)) current = parsed;
      } catch (_e) {
        current = [];
      }
      const existingIds = new Set(current.map((r) => r && r.id));
      for (const ex of EXAMPLE_RULES) {
        if (!existingIds.has(ex.id)) current.push(ex);
      }
      textarea.value = JSON.stringify(current, null, 2);
      setStatus("已插入规则模板示例，请修改后点击“保存全部设置”。", false);
    });

    document.getElementById("ph-btn-format").addEventListener("click", () => {
      const textarea = document.getElementById("ph-customResolvers");
      try {
        const parsed = JSON.parse(textarea.value.trim() || "[]");
        if (!Array.isArray(parsed)) {
          throw new Error("顶层结构必须是 JSON 数组");
        }
        textarea.value = JSON.stringify(parsed, null, 2);
        setStatus(`JSON 校验通过，共 ${parsed.length} 条自定义规则。`, false);
      } catch (e) {
        setStatus(`JSON 语法错误：${e.message}`, true);
      }
    });
  }

  function init() {
    if (loadValues()) {
      bindEvents();
    } else {
      setTimeout(() => {
        if (loadValues()) bindEvents();
      }, 150);
    }
  }

  if (document.readyState === "complete" || document.readyState === "interactive") {
    init();
  } else {
    document.addEventListener("DOMContentLoaded", init);
  }
})();
