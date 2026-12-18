/* global Zotero */
(function (root) {
  "use strict";

  const ns = (root.PDFHarvesterModules = root.PDFHarvesterModules || {});
  const PREF_PREFIX = "extensions.pdfharvester.";

  const DEFAULT_ENABLED_SOURCES = [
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

  /**
   * 旧版本保存的 enabledSources 中不含 scihub。
   * 升级后首次读取配置时自动补入一次（之后完全尊重用户在设置面板中的勾选）。
   */
  function migrateEnabledSources(list) {
    let alreadyHandled = false;
    try {
      alreadyHandled = Boolean(Zotero.Prefs.get(PREF_PREFIX + "scihubAutoAdded", true));
    } catch (_e) {
      alreadyHandled = false;
    }
    if (alreadyHandled) {
      return { list, changed: false };
    }
    try {
      setPref("scihubAutoAdded", true);
    } catch (_e) {
      // ignore
    }
    if (!Array.isArray(list) || list.includes("scihub")) {
      return { list, changed: false };
    }
    const next = list.slice();
    const landingIdx = next.indexOf("landing_page");
    if (landingIdx >= 0) {
      next.splice(landingIdx, 0, "scihub");
    } else {
      next.push("scihub");
    }
    return { list: next, changed: true };
  }

  function getPref(key, fallback) {
    try {
      const val = Zotero.Prefs.get(PREF_PREFIX + key, true);
      return val === undefined ? fallback : val;
    } catch (_e) {
      return fallback;
    }
  }

  function setPref(key, value) {
    Zotero.Prefs.set(PREF_PREFIX + key, value, true);
  }

  function getConfig() {
    let enabledSources = DEFAULT_ENABLED_SOURCES.slice();
    try {
      const parsed = JSON.parse(getPref("enabledSources", JSON.stringify(DEFAULT_ENABLED_SOURCES)));
      if (Array.isArray(parsed) && parsed.length > 0) {
        enabledSources = parsed;
      }
    } catch (_e) {
      enabledSources = DEFAULT_ENABLED_SOURCES.slice();
    }

    const migration = migrateEnabledSources(enabledSources);
    enabledSources = migration.list;
    if (migration.changed) {
      try {
        setPref("enabledSources", JSON.stringify(enabledSources));
      } catch (_e) {
        // ignore
      }
    }

    let customResolvers = [];
    try {
      const parsed = JSON.parse(getPref("customResolvers", "[]"));
      if (Array.isArray(parsed)) {
        customResolvers = parsed;
      }
    } catch (_e) {
      customResolvers = [];
    }

    const rawMirrors = getPref("scihubMirrors", "");
    const scihubMirrors =
      ns.Resolvers && typeof ns.Resolvers.normalizeSciHubMirrors === "function"
        ? ns.Resolvers.normalizeSciHubMirrors(rawMirrors)
        : [];

    return {
      autoFetchOnAdd: Boolean(getPref("autoFetchOnAdd", false)),
      skipIfHasPDF: Boolean(getPref("skipIfHasPDF", true)),
      renameAttachment: Boolean(getPref("renameAttachment", true)),
      unpaywallEmail: String(getPref("unpaywallEmail", "zotero-pdf-harvester@example.org") || ""),
      coreApiKey: String(getPref("coreApiKey", "") || ""),
      ezproxyPrefix: String(getPref("ezproxyPrefix", "") || ""),
      scihubMirrors,
      requestTimeoutMs: Math.max(5000, Number(getPref("requestTimeoutMs", 25000)) || 25000),
      maxConcurrency: Math.min(8, Math.max(1, Number(getPref("maxConcurrency", 3)) || 3)),
      minPdfSizeBytes: Math.max(1024, Number(getPref("minPdfSizeBytes", 8192)) || 8192),
      enabledSources,
      customResolvers
    };
  }

  /**
   * Resolve candidate PDF URLs across all enabled sources in configured priority order.
   */
  async function probeCandidatesForMeta(meta, config, sourceOverride) {
    const sourceOrder =
      Array.isArray(sourceOverride) && sourceOverride.length > 0
        ? sourceOverride
        : config.enabledSources;

    const allCandidates = [];
    const seenUrls = new Set();
    const trace = [];

    for (const sourceId of sourceOrder) {
      const resolver = ns.Resolvers.BUILTIN_RESOLVERS[sourceId];
      if (!resolver) continue;
      try {
        const found = await resolver.fn(meta, config);
        trace.push({ source: sourceId, count: found.length });
        for (const c of found) {
          if (c && c.url && !seenUrls.has(c.url)) {
            seenUrls.add(c.url);
            allCandidates.push(c);
          }
        }
      } catch (e) {
        trace.push({ source: sourceId, error: String(e) });
        Zotero.debug(`[PDFHarvester] Resolver ${sourceId} failed: ${e}`);
      }
    }

    return { candidates: allCandidates, trace };
  }

  /**
   * Fetch and attach full-text PDF for a single Zotero.Item.
   * Tries sources sequentially in priority order so we stop immediately on first valid PDF.
   */
  async function fetchForItem(item, options) {
    const opts = options || {};
    if (!item || !item.isRegularItem || !item.isRegularItem()) {
      return {
        status: "skipped",
        reason: "不是常规文献条目",
        itemKey: item ? item.key : null
      };
    }

    const config = getConfig();
    const force = Boolean(opts.force);
    const meta = ns.Metadata.extractItemMetadata(item);

    if (!force && config.skipIfHasPDF) {
      const alreadyHas = await ns.PdfValidator.itemHasValidPdfAttachment(item);
      if (alreadyHas) {
        return {
          status: "skipped",
          reason: "条目已存在有效 PDF 附件",
          itemKey: item.key,
          title: meta.title
        };
      }
    }

    if (!meta.doi && !meta.arxiv && !meta.pmid && !meta.pmcid && !meta.url && !meta.title) {
      return {
        status: "failed",
        reason: "缺少 DOI / arXiv / PMID / URL / 标题等可检索元数据",
        itemKey: item.key,
        title: meta.title
      };
    }

    const sourceOrder =
      Array.isArray(opts.sources) && opts.sources.length > 0
        ? opts.sources
        : config.enabledSources;

    const attempted = [];
    const seenUrls = new Set();

    for (const sourceId of sourceOrder) {
      const resolver = ns.Resolvers.BUILTIN_RESOLVERS[sourceId];
      if (!resolver) continue;

      let candidates = [];
      try {
        candidates = await resolver.fn(meta, config);
      } catch (e) {
        attempted.push({ source: sourceId, error: String(e) });
        continue;
      }

      for (const candidate of candidates) {
        if (!candidate || !candidate.url || seenUrls.has(candidate.url)) continue;
        seenUrls.add(candidate.url);

        const downloaded = await ns.PdfValidator.downloadAndValidatePdf(candidate.url, {
          timeout: config.requestTimeoutMs,
          minSizeBytes: config.minPdfSizeBytes,
          maxHtmlDepth: typeof candidate.maxHtmlDepth === "number" ? candidate.maxHtmlDepth : 1,
          headers: candidate.headers,
          customRegexList: candidate.customRegexList
        });

        if (downloaded && downloaded.bytes) {
          const filename = config.renameAttachment
            ? ns.Metadata.buildSuggestedFilename(meta)
            : `${meta.key || "document"}.pdf`;
          const attachment = await ns.PdfValidator.attachPdfBytesToItem(
            item,
            downloaded.bytes,
            filename,
            candidate.source,
            downloaded.finalUrl
          );
          return {
            status: "success",
            itemKey: item.key,
            itemID: item.id,
            title: meta.title,
            source: candidate.source,
            pdfUrl: downloaded.finalUrl,
            sizeBytes: downloaded.size,
            attachmentKey: attachment ? attachment.key : null,
            attachmentID: attachment ? attachment.id : null
          };
        } else {
          attempted.push({ source: candidate.source, url: candidate.url, result: "invalid_or_unavailable" });
        }
      }
    }

    return {
      status: "not_found",
      reason: "所有已启用渠道均未找到可下载的有效 PDF",
      itemKey: item.key,
      itemID: item.id,
      title: meta.title,
      attemptedCount: attempted.length,
      attempted: attempted.slice(0, 15)
    };
  }

  /**
   * Batch fetch PDFs with concurrency control and optional Zotero.ProgressWindow UI feedback.
   */
  async function fetchForItems(items, options) {
    const opts = options || {};
    const config = getConfig();
    const showProgress = opts.showProgress !== false;
    const regularItems = (items || []).filter((it) => it && it.isRegularItem && it.isRegularItem());

    if (regularItems.length === 0) {
      return { total: 0, success: 0, skipped: 0, notFound: 0, failed: 0, results: [] };
    }

    let progressWin = null;
    const progressMap = new Map();
    if (showProgress && typeof Zotero.ProgressWindow === "function") {
      try {
        progressWin = new Zotero.ProgressWindow({ closeOnClick: true });
        progressWin.changeHeadline(`PDF Harvester：正在获取 ${regularItems.length} 篇文献全文`);
        progressWin.show();
      } catch (_e) {
        progressWin = null;
      }
    }

    const results = new Array(regularItems.length);
    let cursor = 0;
    const concurrency = Math.min(config.maxConcurrency, regularItems.length);

    async function worker() {
      while (cursor < regularItems.length) {
        const index = cursor++;
        const item = regularItems[index];
        const title = (item.getField("title") || item.key || "未命名文献").slice(0, 60);

        let itemProgress = null;
        if (progressWin) {
          try {
            itemProgress = new progressWin.ItemProgress(
              "chrome://zotero/skin/treeitem-attachment-pdf.png",
              `正在获取：${title}`
            );
            itemProgress.setProgress(25);
            progressMap.set(index, itemProgress);
          } catch (_e) {
            itemProgress = null;
          }
        }

        let res;
        try {
          res = await fetchForItem(item, opts);
        } catch (err) {
          res = { status: "failed", reason: String(err), itemKey: item.key, title };
        }
        results[index] = res;

        if (itemProgress) {
          try {
            if (res.status === "success") {
              itemProgress.setProgress(100);
              itemProgress.setText(`成功 [${res.source}]：${title}`);
            } else if (res.status === "skipped") {
              itemProgress.setProgress(100);
              itemProgress.setText(`跳过（${res.reason}）：${title}`);
            } else {
              itemProgress.setError();
              itemProgress.setText(`未找到 PDF：${title}`);
            }
          } catch (_e) {
            // ignore progress update error
          }
        }
      }
    }

    const workers = [];
    for (let i = 0; i < concurrency; i++) {
      workers.push(worker());
    }
    await Promise.all(workers);

    const summary = {
      total: results.length,
      success: results.filter((r) => r && r.status === "success").length,
      skipped: results.filter((r) => r && r.status === "skipped").length,
      notFound: results.filter((r) => r && r.status === "not_found").length,
      failed: results.filter((r) => r && r.status === "failed").length,
      results
    };

    if (progressWin) {
      try {
        progressWin.changeHeadline(
          `PDF 获取完成：成功 ${summary.success} / 跳过 ${summary.skipped} / 未找到 ${summary.notFound + summary.failed}`
        );
        progressWin.startCloseTimer(6000);
      } catch (_e) {
        // ignore
      }
    }

    return summary;
  }

  /**
   * Probe available candidate URLs without downloading (for diagnostics / AI preview).
   */
  async function probeForItem(item, sourceOverride) {
    const config = getConfig();
    const meta = ns.Metadata.extractItemMetadata(item);
    const probed = await probeCandidatesForMeta(meta, config, sourceOverride);
    return {
      metadata: meta,
      candidateCount: probed.candidates.length,
      candidates: probed.candidates,
      trace: probed.trace
    };
  }

  ns.Harvester = {
    PREF_PREFIX,
    DEFAULT_ENABLED_SOURCES,
    getPref,
    setPref,
    getConfig,
    fetchForItem,
    fetchForItems,
    probeForItem
  };
})(this);
