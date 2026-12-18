/* global Zotero */
(function (root) {
  "use strict";

  const ns = (root.PDFHarvesterModules = root.PDFHarvesterModules || {});

  function cleanString(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  function normalizeDOI(raw) {
    if (!raw || typeof raw !== "string") return "";
    let s = raw.trim();
    // Strip common prefixes
    s = s.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "");
    s = s.replace(/^doi:\s*/i, "");
    // Extract canonical DOI pattern
    const match = s.match(/(10\.\d{4,9}\/[^\s"'<>]+)/i);
    if (!match) return "";
    let doi = match[1].replace(/[.,;)\]]+$/, "");
    return doi;
  }

  function normalizeArxivId(raw) {
    if (!raw || typeof raw !== "string") return "";
    const s = raw.trim();
    // New-style: 2301.12345 or 2301.12345v2
    let m = s.match(/(?:arxiv\.org\/(?:abs|pdf|html)\/|arxiv:\s*|10\.48550\/arxiv\.)(\d{4}\.\d{4,5}(?:v\d+)?)/i);
    if (m) return m[1];
    // Old-style: hep-th/9901001
    m = s.match(/(?:arxiv\.org\/(?:abs|pdf)\/|arxiv:\s*)([a-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?)/i);
    if (m) return m[1];
    return "";
  }

  function extractFromExtra(extra, keyRegex) {
    if (!extra || typeof extra !== "string") return "";
    const lines = extra.split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(keyRegex);
      if (m && m[1]) {
        return m[1].trim();
      }
    }
    return "";
  }

  function safeGetField(item, fieldName) {
    try {
      return cleanString(item.getField(fieldName));
    } catch (_e) {
      return "";
    }
  }

  function extractYear(dateStr) {
    if (!dateStr) return "";
    const m = String(dateStr).match(/\b(19|20)\d{2}\b/);
    return m ? m[0] : "";
  }

  function getFirstAuthorLastName(item) {
    try {
      const creators = item.getCreators ? item.getCreators() : [];
      if (creators && creators.length > 0) {
        return cleanString(creators[0].lastName || creators[0].name || "");
      }
    } catch (_e) {
      // ignore
    }
    return "";
  }

  /**
   * Extract normalized bibliographic identifiers and metadata from a Zotero.Item.
   */
  function extractItemMetadata(item) {
    const title = safeGetField(item, "title");
    const url = safeGetField(item, "url");
    const extra = safeGetField(item, "extra");
    const date = safeGetField(item, "date");
    const publicationTitle = safeGetField(item, "publicationTitle");
    const archiveLocation = safeGetField(item, "archiveLocation");

    let doi = normalizeDOI(safeGetField(item, "DOI"));
    if (!doi) {
      doi = normalizeDOI(extractFromExtra(extra, /^DOI:\s*(.+)$/i));
    }
    if (!doi && url) {
      doi = normalizeDOI(url);
    }

    let pmid = extractFromExtra(extra, /^PMID:\s*(\d+)$/i);
    if (!pmid && url) {
      const pm = url.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/i);
      if (pm) pmid = pm[1];
    }

    let pmcid = extractFromExtra(extra, /^PMCID:\s*(PMC\d+)$/i);
    if (!pmcid && url) {
      const pcm = url.match(/pmc\.ncbi\.nlm\.nih\.gov\/articles\/(PMC\d+)|ncbi\.nlm\.nih\.gov\/pmc\/articles\/(PMC\d+)/i);
      if (pcm) pmcid = (pcm[1] || pcm[2] || "").toUpperCase();
    }

    let arxiv =
      normalizeArxivId(extractFromExtra(extra, /^arXiv:\s*(.+)$/i)) ||
      normalizeArxivId(archiveLocation) ||
      normalizeArxivId(url) ||
      normalizeArxivId(doi);

    const year = extractYear(date);
    const firstAuthor = getFirstAuthorLastName(item);

    return {
      itemID: item.id,
      key: item.key,
      libraryID: item.libraryID,
      title,
      doi,
      pmid,
      pmcid,
      arxiv,
      url,
      year,
      firstAuthor,
      publicationTitle
    };
  }

  function normalizeTitleForComparison(title) {
    return cleanString(title)
      .toLowerCase()
      .replace(/<[^>]+>/g, " ")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  /**
   * Compute simple token Jaccard similarity between two titles to guard against false positives.
   */
  function titleSimilarity(titleA, titleB) {
    const a = normalizeTitleForComparison(titleA);
    const b = normalizeTitleForComparison(titleB);
    if (!a || !b) return 0;
    if (a === b) return 1;
    const setA = new Set(a.split(" ").filter((t) => t.length > 1));
    const setB = new Set(b.split(" ").filter((t) => t.length > 1));
    if (setA.size === 0 || setB.size === 0) return 0;
    let intersection = 0;
    for (const token of setA) {
      if (setB.has(token)) intersection++;
    }
    const union = setA.size + setB.size - intersection;
    return union === 0 ? 0 : intersection / union;
  }

  function sanitizeFilename(name) {
    return cleanString(name)
      .replace(/[\\/:*?"<>|\r\n\t]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140);
  }

  function buildSuggestedFilename(meta) {
    const parts = [];
    if (meta.firstAuthor) parts.push(meta.firstAuthor);
    if (meta.year) parts.push(meta.year);
    if (meta.title) parts.push(meta.title);
    const base = sanitizeFilename(parts.join(" - ") || meta.doi || meta.key || "document");
    return `${base}.pdf`;
  }

  ns.Metadata = {
    cleanString,
    normalizeDOI,
    normalizeArxivId,
    extractItemMetadata,
    normalizeTitleForComparison,
    titleSimilarity,
    sanitizeFilename,
    buildSuggestedFilename
  };
})(this);
