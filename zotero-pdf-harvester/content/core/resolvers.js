/* global Zotero */
(function (root) {
  "use strict";

  const ns = (root.PDFHarvesterModules = root.PDFHarvesterModules || {});

  async function fetchJson(url, options) {
    const opts = options || {};
    const timeout = opts.timeout || 15000;
    const headers = Object.assign(
      {
        Accept: "application/json",
        "User-Agent": "Zotero-PDF-Harvester/1.0 (Academic Reference Manager)"
      },
      opts.headers || {}
    );
    try {
      const xhr = await Zotero.HTTP.request("GET", url, {
        headers,
        timeout,
        followRedirects: true,
        successCodes: false
      });
      if (!xhr || xhr.status < 200 || xhr.status >= 300) {
        return null;
      }
      return JSON.parse(xhr.responseText);
    } catch (e) {
      Zotero.debug(`[PDFHarvester] fetchJson failed (${url}): ${e}`);
      return null;
    }
  }

  async function fetchText(url, options) {
    const opts = options || {};
    const timeout = opts.timeout || 15000;
    const headers = Object.assign(
      {
        "User-Agent": "Zotero-PDF-Harvester/1.0 (Academic Reference Manager)"
      },
      opts.headers || {}
    );
    try {
      const xhr = await Zotero.HTTP.request("GET", url, {
        headers,
        timeout,
        followRedirects: true,
        successCodes: false
      });
      if (!xhr || xhr.status < 200 || xhr.status >= 300) {
        return "";
      }
      return xhr.responseText || "";
    } catch (e) {
      Zotero.debug(`[PDFHarvester] fetchText failed (${url}): ${e}`);
      return "";
    }
  }

  function dedupeCandidates(list) {
    const seen = new Set();
    const out = [];
    for (const item of list) {
      if (!item || !item.url) continue;
      const key = item.url.trim();
      if (!/^https?:\/\//i.test(key) || seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  }

  // 1. arXiv
  async function resolveArxiv(meta, config) {
    const candidates = [];
    if (meta.arxiv) {
      candidates.push({
        source: "arxiv",
        url: `https://arxiv.org/pdf/${encodeURIComponent(meta.arxiv)}.pdf`,
        maxHtmlDepth: 0
      });
      return candidates;
    }

    if (meta.title && meta.title.length >= 12) {
      const query = encodeURIComponent(`ti:"${meta.title.replace(/"/g, "")}"`);
      const xml = await fetchText(
        `https://export.arxiv.org/api/query?search_query=${query}&start=0&max_results=3`,
        { timeout: config.requestTimeoutMs }
      );
      if (xml) {
        const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
        let m;
        while ((m = entryRegex.exec(xml)) !== null) {
          const block = m[1];
          const idMatch = block.match(/<id>([^<]+)<\/id>/i);
          const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
          if (idMatch && titleMatch) {
            const sim = ns.Metadata.titleSimilarity(meta.title, titleMatch[1]);
            if (sim >= 0.85) {
              const arxivId = ns.Metadata.normalizeArxivId(idMatch[1]);
              if (arxivId) {
                candidates.push({
                  source: "arxiv",
                  url: `https://arxiv.org/pdf/${arxivId}.pdf`,
                  maxHtmlDepth: 0
                });
              }
            }
          }
        }
      }
    }
    return dedupeCandidates(candidates);
  }

  // 2. bioRxiv / medRxiv
  async function resolveBiorxiv(meta, _config) {
    const candidates = [];
    const doi = meta.doi;
    const url = meta.url || "";

    if (doi && /^10\.1101\//i.test(doi)) {
      candidates.push({
        source: "biorxiv",
        url: `https://www.biorxiv.org/content/${doi}v1.full.pdf`,
        maxHtmlDepth: 1
      });
      candidates.push({
        source: "medrxiv",
        url: `https://www.medrxiv.org/content/${doi}v1.full.pdf`,
        maxHtmlDepth: 1
      });
      candidates.push({
        source: "biorxiv",
        url: `https://www.biorxiv.org/content/${doi}.full.pdf`,
        maxHtmlDepth: 1
      });
    } else if (/https?:\/\/(?:www\.)?(biorxiv|medrxiv)\.org\/content\//i.test(url)) {
      const clean = url.replace(/\.full(?:\.pdf)?(?:\?.*)?$/i, "");
      candidates.push({
        source: "biorxiv",
        url: `${clean}.full.pdf`,
        maxHtmlDepth: 1
      });
    }
    return dedupeCandidates(candidates);
  }

  // 3. Unpaywall
  async function resolveUnpaywall(meta, config) {
    if (!meta.doi) return [];
    const email = (config.unpaywallEmail || "zotero-pdf-harvester@example.org").trim();
    const apiUrl = `https://api.unpaywall.org/v2/${encodeURIComponent(meta.doi)}?email=${encodeURIComponent(email)}`;
    const data = await fetchJson(apiUrl, { timeout: config.requestTimeoutMs });
    if (!data) return [];

    const candidates = [];
    if (data.best_oa_location) {
      if (data.best_oa_location.url_for_pdf) {
        candidates.push({ source: "unpaywall", url: data.best_oa_location.url_for_pdf, maxHtmlDepth: 1 });
      }
      if (data.best_oa_location.url_for_landing_page) {
        candidates.push({ source: "unpaywall", url: data.best_oa_location.url_for_landing_page, maxHtmlDepth: 1 });
      }
    }
    if (Array.isArray(data.oa_locations)) {
      for (const loc of data.oa_locations) {
        if (loc && loc.url_for_pdf) {
          candidates.push({ source: "unpaywall", url: loc.url_for_pdf, maxHtmlDepth: 1 });
        }
      }
    }
    return dedupeCandidates(candidates);
  }

  // 4. OpenAlex
  async function resolveOpenAlex(meta, config) {
    let work = null;
    if (meta.doi) {
      work = await fetchJson(
        `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(meta.doi)}`,
        { timeout: config.requestTimeoutMs }
      );
    } else if (meta.title && meta.title.length >= 10) {
      const searchRes = await fetchJson(
        `https://api.openalex.org/works?search=${encodeURIComponent(meta.title)}&per-page=3`,
        { timeout: config.requestTimeoutMs }
      );
      if (searchRes && Array.isArray(searchRes.results)) {
        for (const r of searchRes.results) {
          if (r && r.title && ns.Metadata.titleSimilarity(meta.title, r.title) >= 0.85) {
            work = r;
            break;
          }
        }
      }
    }

    if (!work) return [];
    const candidates = [];
    const pushLoc = (loc) => {
      if (!loc) return;
      if (loc.pdf_url) candidates.push({ source: "openalex", url: loc.pdf_url, maxHtmlDepth: 1 });
    };
    pushLoc(work.best_oa_location);
    pushLoc(work.primary_location);
    if (work.open_access && work.open_access.oa_url) {
      candidates.push({ source: "openalex", url: work.open_access.oa_url, maxHtmlDepth: 1 });
    }
    if (Array.isArray(work.locations)) {
      for (const loc of work.locations) {
        pushLoc(loc);
      }
    }
    return dedupeCandidates(candidates);
  }

  // 5. Semantic Scholar
  async function resolveSemanticScholar(meta, config) {
    const fields = "title,openAccessPdf,externalIds";
    let paper = null;

    let paperId = "";
    if (meta.doi) paperId = `DOI:${meta.doi}`;
    else if (meta.arxiv) paperId = `ARXIV:${meta.arxiv.replace(/v\d+$/i, "")}`;
    else if (meta.pmid) paperId = `PMID:${meta.pmid}`;

    if (paperId) {
      paper = await fetchJson(
        `https://api.semanticscholar.org/graph/v1/paper/${encodeURIComponent(paperId)}?fields=${fields}`,
        { timeout: config.requestTimeoutMs }
      );
    } else if (meta.title && meta.title.length >= 10) {
      const searchRes = await fetchJson(
        `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(meta.title)}&limit=3&fields=${fields}`,
        { timeout: config.requestTimeoutMs }
      );
      if (searchRes && Array.isArray(searchRes.data)) {
        for (const item of searchRes.data) {
          if (item && item.title && ns.Metadata.titleSimilarity(meta.title, item.title) >= 0.85) {
            paper = item;
            break;
          }
        }
      }
    }

    if (!paper) return [];
    const candidates = [];
    if (paper.openAccessPdf && paper.openAccessPdf.url) {
      candidates.push({ source: "semantic_scholar", url: paper.openAccessPdf.url, maxHtmlDepth: 1 });
    }
    if (paper.externalIds && paper.externalIds.ArXiv) {
      candidates.push({
        source: "semantic_scholar",
        url: `https://arxiv.org/pdf/${paper.externalIds.ArXiv}.pdf`,
        maxHtmlDepth: 0
      });
    }
    return dedupeCandidates(candidates);
  }

  // 6. PubMed Central (PMC)
  async function resolvePMC(meta, config) {
    let pmcid = meta.pmcid;
    if (!pmcid && (meta.doi || meta.pmid)) {
      const id = meta.pmid || meta.doi;
      const conv = await fetchJson(
        `https://www.ncbi.nlm.nih.gov/pmc/utils/idconv/v1.0/?tool=zotero-pdf-harvester&email=${encodeURIComponent(
          config.unpaywallEmail || "zotero@example.org"
        )}&ids=${encodeURIComponent(id)}&format=json`,
        { timeout: config.requestTimeoutMs }
      );
      if (conv && Array.isArray(conv.records) && conv.records[0] && conv.records[0].pmcid) {
        pmcid = conv.records[0].pmcid;
      }
    }

    if (!pmcid) return [];
    const cleanPmc = pmcid.toUpperCase().startsWith("PMC") ? pmcid.toUpperCase() : `PMC${pmcid}`;
    return [
      {
        source: "pmc",
        url: `https://pmc.ncbi.nlm.nih.gov/articles/${cleanPmc}/pdf/`,
        maxHtmlDepth: 1
      },
      {
        source: "pmc",
        url: `https://europepmc.org/backend/ptpmcrender.fcgi?accid=${cleanPmc}&blobtype=pdf`,
        maxHtmlDepth: 0
      }
    ];
  }

  // 7. Europe PMC
  async function resolveEuropePMC(meta, config) {
    let query = "";
    if (meta.pmcid) query = `PMCID:${meta.pmcid}`;
    else if (meta.pmid) query = `EXT_ID:${meta.pmid}`;
    else if (meta.doi) query = `DOI:"${meta.doi}"`;
    else if (meta.title && meta.title.length >= 12) query = `TITLE:"${meta.title.replace(/"/g, "")}"`;
    else return [];

    const data = await fetchJson(
      `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(query)}&resultType=core&format=json&pageSize=3`,
      { timeout: config.requestTimeoutMs }
    );
    if (!data || !data.resultList || !Array.isArray(data.resultList.result)) return [];

    const candidates = [];
    for (const r of data.resultList.result) {
      if (!meta.doi && !meta.pmid && !meta.pmcid && r.title) {
        if (ns.Metadata.titleSimilarity(meta.title, r.title) < 0.85) continue;
      }
      if (r.pmcid) {
        candidates.push({
          source: "europe_pmc",
          url: `https://europepmc.org/backend/ptpmcrender.fcgi?accid=${r.pmcid}&blobtype=pdf`,
          maxHtmlDepth: 0
        });
      }
      if (r.fullTextUrlList && Array.isArray(r.fullTextUrlList.fullTextUrl)) {
        for (const u of r.fullTextUrlList.fullTextUrl) {
          if (u && u.url && (/pdf/i.test(u.documentStyle || "") || /pdf/i.test(u.url))) {
            candidates.push({ source: "europe_pmc", url: u.url, maxHtmlDepth: 1 });
          }
        }
      }
    }
    return dedupeCandidates(candidates);
  }

  // 8. Crossref TDM / Direct PDF links
  async function resolveCrossref(meta, config) {
    if (!meta.doi) return [];
    const data = await fetchJson(
      `https://api.crossref.org/works/${encodeURIComponent(meta.doi)}`,
      { timeout: config.requestTimeoutMs }
    );
    if (!data || !data.message || !Array.isArray(data.message.link)) return [];

    const candidates = [];
    for (const link of data.message.link) {
      if (!link || !link.URL) continue;
      if (/pdf/i.test(link["content-type"] || "") || /\.pdf(\?|$)/i.test(link.URL)) {
        candidates.push({ source: "crossref", url: link.URL, maxHtmlDepth: 1 });
      }
    }
    return dedupeCandidates(candidates);
  }

  // 9. CORE API v3
  async function resolveCORE(meta, config) {
    const q = meta.doi ? `doi:"${meta.doi}"` : meta.title ? `title:"${meta.title.replace(/"/g, "")}"` : "";
    if (!q) return [];
    const headers = {};
    if (config.coreApiKey) {
      headers.Authorization = `Bearer ${config.coreApiKey.trim()}`;
    }
    const data = await fetchJson(
      `https://api.core.ac.uk/v3/search/works?q=${encodeURIComponent(q)}&limit=3`,
      { timeout: config.requestTimeoutMs, headers }
    );
    if (!data || !Array.isArray(data.results)) return [];

    const candidates = [];
    for (const work of data.results) {
      if (!meta.doi && work.title && ns.Metadata.titleSimilarity(meta.title, work.title) < 0.85) {
        continue;
      }
      if (work.downloadUrl) {
        candidates.push({ source: "core", url: work.downloadUrl, maxHtmlDepth: 1 });
      }
      if (Array.isArray(work.sourceFulltextUrls)) {
        for (const u of work.sourceFulltextUrls) {
          if (u) candidates.push({ source: "core", url: u, maxHtmlDepth: 1 });
        }
      }
    }
    return dedupeCandidates(candidates);
  }

  // 10. DOAJ
  async function resolveDOAJ(meta, config) {
    if (!meta.doi) return [];
    const data = await fetchJson(
      `https://doaj.org/api/search/articles/doi:${encodeURIComponent(meta.doi)}`,
      { timeout: config.requestTimeoutMs }
    );
    if (!data || !Array.isArray(data.results)) return [];

    const candidates = [];
    for (const r of data.results) {
      const links = r && r.bibjson && Array.isArray(r.bibjson.link) ? r.bibjson.link : [];
      for (const l of links) {
        if (l && l.url && (l.type === "fulltext" || /pdf/i.test(l.content_type || "") || /\.pdf/i.test(l.url))) {
          candidates.push({ source: "doaj", url: l.url, maxHtmlDepth: 1 });
        }
      }
    }
    return dedupeCandidates(candidates);
  }

  // 11. Landing Page & Institutional EZproxy
  async function resolveLandingPage(meta, config) {
    const candidates = [];
    const proxyPrefix = (config.ezproxyPrefix || "").trim();

    function applyProxy(rawUrl) {
      if (!proxyPrefix || !rawUrl) return "";
      if (proxyPrefix.includes("{url}")) {
        return proxyPrefix.replace(/\{url\}/g, encodeURIComponent(rawUrl));
      }
      return `${proxyPrefix}${rawUrl}`;
    }

    if (meta.url) {
      if (proxyPrefix) {
        candidates.push({ source: "ezproxy_url", url: applyProxy(meta.url), maxHtmlDepth: 2 });
      }
      candidates.push({ source: "landing_page", url: meta.url, maxHtmlDepth: 1 });
    }
    if (meta.doi) {
      const doiUrl = `https://doi.org/${meta.doi}`;
      if (proxyPrefix) {
        candidates.push({ source: "ezproxy_doi", url: applyProxy(doiUrl), maxHtmlDepth: 2 });
      }
      candidates.push({ source: "landing_page", url: doiUrl, maxHtmlDepth: 1 });
    }
    return dedupeCandidates(candidates);
  }

  // 12. Sci-Hub（SCI 付费全文兜底渠道，按 DOI 直连；无 DOI 时回退到 URL / PMID）
  const DEFAULT_SCIHUB_MIRRORS = [
    "https://sci-hub.ee",
    "https://sci-hub.se",
    "https://sci-hub.st",
    "https://sci-hub.ru"
  ];

  /**
   * Sci-Hub 结果页专用提取正则（在通用 meta / iframe / embed / href 规则之前执行）：
   * - 页面用 <iframe id="pdf" src="..."> 嵌入 PDF 阅读器（属性顺序不固定）；
   * - “保存”按钮的 onclick 中通过 location.href = '...' 给出 PDF 直链（可能是 JS 转义字符串）；
   * - 部分镜像在脚本变量中给出 PDF 地址。
   */
  const SCIHUB_EXTRA_REGEXES = [
    "<iframe[^>]+id=[\"']pdf[\"'][^>]+src=[\"']([^\"']+)[\"']",
    "<iframe[^>]+src=[\"']([^\"']+)[\"'][^>]+id=[\"']pdf[\"']",
    "(?:window\\.)?location(?:\\.href)?\\s*=\\s*[\"']([^\"']*(?:\\.pdf|\\/downloads\\/)[^\"']*)[\"']",
    "(?:var|let|const)\\s+pdf\\s*=\\s*[\"']([^\"']+)[\"']",
    "(?:data-pdf|data-download-url)=[\"']([^\"']+)[\"']"
  ];

  /**
   * Normalize user-configured Sci-Hub mirror list (array or comma/newline/space separated string).
   */
  function normalizeSciHubMirrors(raw) {
    const items = Array.isArray(raw)
      ? raw
      : String(raw || "")
          .split(/[\s,;]+/)
          .map((s) => s.trim())
          .filter(Boolean);
    const out = [];
    const seen = new Set();
    for (const item of items) {
      let base = String(item || "").trim();
      if (!base) continue;
      if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(base)) base = `https://${base}`;
      let parsed;
      try {
        parsed = new URL(base);
      } catch (_e) {
        continue;
      }
      if (!/^https?:$/i.test(parsed.protocol) || !parsed.hostname) continue;
      const normalized = `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      out.push(normalized);
    }
    return out.length > 0 ? out : DEFAULT_SCIHUB_MIRRORS.slice();
  }

  /**
   * Build a Sci-Hub URL path from a DOI. Slashes are path separators and stay as-is;
   * only characters that would break URL parsing (space, #, ?, <, >, %, ...) are escaped,
   * keeping the DOI readable just like doi.org does.
   */
  function encodeDoiPath(doi) {
    return String(doi || "")
      .split("/")
      .map((segment) => segment.replace(/[%#?<>\[\]^`{|}"\\\s]/g, (ch) => encodeURIComponent(ch)))
      .join("/");
  }

  async function resolveSciHub(meta, config) {
    const targets = [];
    if (meta.doi) {
      targets.push(encodeDoiPath(meta.doi));
    } else if (meta.url && /^https?:\/\//i.test(meta.url)) {
      targets.push(meta.url);
    } else if (meta.pmid) {
      targets.push(encodeURIComponent(meta.pmid));
    }
    if (targets.length === 0) return [];

    const mirrors = normalizeSciHubMirrors(config && config.scihubMirrors);
    const candidates = [];
    for (const target of targets) {
      for (const mirror of mirrors) {
        candidates.push({
          source: "scihub",
          url: `${mirror}/${target}`,
          maxHtmlDepth: 1,
          customRegexList: SCIHUB_EXTRA_REGEXES
        });
      }
    }
    return dedupeCandidates(candidates);
  }

  /**
   * Interpolate template variables for custom resolvers.
   * Supported placeholders: {doi}, {doi_encoded}, {title}, {title_encoded}, {pmid}, {pmcid}, {arxiv}, {url}, {url_encoded}
   */
  function renderTemplate(template, meta) {
    if (!template || typeof template !== "string") return "";
    const vars = {
      doi: meta.doi || "",
      doi_encoded: encodeURIComponent(meta.doi || ""),
      title: meta.title || "",
      title_encoded: encodeURIComponent(meta.title || ""),
      pmid: meta.pmid || "",
      pmcid: meta.pmcid || "",
      arxiv: meta.arxiv || "",
      url: meta.url || "",
      url_encoded: encodeURIComponent(meta.url || "")
    };

    // Check required placeholders are non-empty
    const placeholders = template.match(/\{([a-z_]+)\}/g) || [];
    for (const ph of placeholders) {
      const key = ph.slice(1, -1);
      if (!(key in vars) || !vars[key]) {
        return "";
      }
    }

    return template.replace(/\{([a-z_]+)\}/g, (_all, key) => vars[key] || "");
  }

  // 13. User-configured Custom Resolvers Engine
  async function resolveCustomResolvers(meta, config) {
    const rules = Array.isArray(config.customResolvers) ? config.customResolvers : [];
    const enabledRules = rules
      .filter((r) => r && r.enabled !== false)
      .sort((a, b) => (Number(a.priority) || 100) - (Number(b.priority) || 100));

    const candidates = [];
    for (const rule of enabledRules) {
      const templates = Array.isArray(rule.urlTemplates)
        ? rule.urlTemplates
        : rule.urlTemplate
        ? [rule.urlTemplate]
        : [];
      const mode = rule.mode || "auto"; // "direct_pdf" | "html_extract" | "auto"
      const maxHtmlDepth = mode === "direct_pdf" ? 0 : mode === "html_extract" ? 2 : 1;
      const customRegexList = Array.isArray(rule.extractRegexes)
        ? rule.extractRegexes
        : rule.extractRegex
        ? [rule.extractRegex]
        : [];

      for (const tpl of templates) {
        const builtUrl = renderTemplate(tpl, meta);
        if (!builtUrl) continue;
        candidates.push({
          source: `custom:${rule.name || rule.id || "resolver"}`,
          url: builtUrl,
          maxHtmlDepth,
          headers: rule.headers && typeof rule.headers === "object" ? rule.headers : undefined,
          customRegexList
        });
      }
    }
    return dedupeCandidates(candidates);
  }

  const BUILTIN_RESOLVERS = {
    arxiv: { id: "arxiv", name: "arXiv", fn: resolveArxiv },
    biorxiv: { id: "biorxiv", name: "bioRxiv / medRxiv", fn: resolveBiorxiv },
    unpaywall: { id: "unpaywall", name: "Unpaywall", fn: resolveUnpaywall },
    openalex: { id: "openalex", name: "OpenAlex", fn: resolveOpenAlex },
    semantic_scholar: { id: "semantic_scholar", name: "Semantic Scholar", fn: resolveSemanticScholar },
    pmc: { id: "pmc", name: "PubMed Central (PMC)", fn: resolvePMC },
    europe_pmc: { id: "europe_pmc", name: "Europe PMC", fn: resolveEuropePMC },
    crossref: { id: "crossref", name: "Crossref PDF", fn: resolveCrossref },
    core: { id: "core", name: "CORE", fn: resolveCORE },
    doaj: { id: "doaj", name: "DOAJ", fn: resolveDOAJ },
    scihub: { id: "scihub", name: "Sci-Hub（SCI 全文兜底）", fn: resolveSciHub },
    landing_page: { id: "landing_page", name: "DOI 落地页 / EZproxy", fn: resolveLandingPage },
    custom_resolvers: { id: "custom_resolvers", name: "自定义解析源规则", fn: resolveCustomResolvers }
  };

  ns.Resolvers = {
    BUILTIN_RESOLVERS,
    DEFAULT_SCIHUB_MIRRORS,
    normalizeSciHubMirrors,
    renderTemplate
  };
})(this);
