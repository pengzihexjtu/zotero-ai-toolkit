/* global Zotero, IOUtils, PathUtils, TextDecoder */
(function (root) {
  "use strict";

  const ns = (root.PDFHarvesterModules = root.PDFHarvesterModules || {});

  const DEFAULT_USER_AGENT =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0";

  /**
   * Check whether a Uint8Array starts with (or contains within the first 1024 bytes) the %PDF- magic header.
   */
  function isValidPdfBytes(bytes, minSizeBytes) {
    if (!bytes || bytes.byteLength < (minSizeBytes || 8192)) {
      return false;
    }
    const limit = Math.min(bytes.byteLength - 5, 1024);
    for (let i = 0; i <= limit; i++) {
      // %PDF- => 0x25 0x50 0x44 0x46 0x2D
      if (
        bytes[i] === 0x25 &&
        bytes[i + 1] === 0x50 &&
        bytes[i + 2] === 0x44 &&
        bytes[i + 3] === 0x46 &&
        bytes[i + 4] === 0x2d
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Decode JS string literal escapes (e.g. "https:\/\/host\/file.pdf?a=1\u0026b=2")
   * commonly produced by inline onclick handlers such as location.href = '...'.
   */
  function decodeJsStringEscapes(value) {
    if (!value || value.indexOf("\\") === -1) return value;
    return value
      .replace(/\\u([0-9a-fA-F]{4})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\x([0-9a-fA-F]{2})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\([/\\"'?&=])/g, "$1");
  }

  function resolveUrl(href, baseUrl) {
    if (!href) return "";
    let cleaned = String(href)
      .trim()
      .replace(/&amp;/g, "&")
      .replace(/^['"]|['"]$/g, "");
    cleaned = decodeJsStringEscapes(cleaned).trim();
    if (!cleaned || cleaned.startsWith("javascript:") || cleaned.startsWith("data:") || cleaned.startsWith("#")) {
      return "";
    }
    if (cleaned.startsWith("//")) {
      try {
        const base = new URL(baseUrl);
        return `${base.protocol}${cleaned}`;
      } catch (_e) {
        return `https:${cleaned}`;
      }
    }
    try {
      return new URL(cleaned, baseUrl).href;
    } catch (_e) {
      return "";
    }
  }

  /**
   * Extract likely PDF download URLs from an HTML landing or resolver page.
   * Supports custom regex patterns in addition to standard academic metadata tags and embedded viewers.
   */
  function extractPdfUrlsFromHtml(html, baseUrl, customRegexList) {
    if (!html || typeof html !== "string") return [];
    const results = [];
    const seen = new Set();

    function pushCandidate(rawUrl) {
      const resolved = resolveUrl(rawUrl, baseUrl);
      if (resolved && !seen.has(resolved) && /^https?:\/\//i.test(resolved)) {
        seen.add(resolved);
        results.push(resolved);
      }
    }

    // 1. User-supplied custom regexes first (highest priority)
    if (Array.isArray(customRegexList)) {
      for (const pattern of customRegexList) {
        if (!pattern) continue;
        try {
          const re = new RegExp(pattern, "gi");
          let m;
          while ((m = re.exec(html)) !== null) {
            pushCandidate(m[1] || m[0]);
          }
        } catch (_e) {
          // ignore malformed regex
        }
      }
    }

    // 2. Standard academic <meta name="citation_pdf_url" content="...">
    const metaPatterns = [
      /<meta[^>]+name=["']citation_pdf_url["'][^>]+content=["']([^"']+)["'][^>]*>/gi,
      /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']citation_pdf_url["'][^>]*>/gi,
      /<meta[^>]+name=["'](?:bepress_citation_pdf_url|eprints\.document_url|wkhealth_pdf_url)["'][^>]+content=["']([^"']+)["'][^>]*>/gi,
      /<link[^>]+type=["']application\/pdf["'][^>]+href=["']([^"']+)["'][^>]*>/gi,
      /<link[^>]+href=["']([^"']+)["'][^>]+type=["']application\/pdf["'][^>]*>/gi
    ];
    for (const re of metaPatterns) {
      let m;
      while ((m = re.exec(html)) !== null) {
        pushCandidate(m[1]);
      }
    }

    // 3. Embedded PDF viewers (<embed>, <iframe>, <object>)
    const embedPatterns = [
      /<(?:embed|iframe)[^>]+(?:src|data-src)=["']([^"']+(?:\.pdf[^"']*|\bpdf\b[^"']*))["'][^>]*>/gi,
      /<object[^>]+data=["']([^"']+(?:\.pdf[^"']*|\bpdf\b[^"']*))["'][^>]*>/gi,
      /location\.href\s*=\s*['"]([^'"]+\.pdf[^'"]*)['"]/gi
    ];
    for (const re of embedPatterns) {
      let m;
      while ((m = re.exec(html)) !== null) {
        pushCandidate(m[1]);
      }
    }

    // 4. Direct .pdf anchors or common publisher PDF links
    const anchorPatterns = [
      /<a[^>]+href=["']([^"']+\.pdf(?:\?[^"']*)?(?:#[^"']*)?)["'][^>]*>/gi,
      /<a[^>]+href=["']([^"']*(?:\/pdf\/|\/download\/|download=true|format=pdf|type=pdf)[^"']*)["'][^>]*>/gi,
      /button[^>]+onclick=["'][^"']*location\.href=['"]([^'"]+)['"][^"']*["']/gi
    ];
    for (const re of anchorPatterns) {
      let m;
      while ((m = re.exec(html)) !== null) {
        pushCandidate(m[1]);
      }
    }

    return results;
  }

  /**
   * Perform an HTTP GET returning binary Uint8Array and response metadata.
   */
  async function fetchBinary(url, options) {
    const opts = options || {};
    const timeout = opts.timeout || 25000;
    const headers = Object.assign(
      {
        "User-Agent": DEFAULT_USER_AGENT,
        Accept: "application/pdf,application/octet-stream;q=0.9,text/html;q=0.8,*/*;q=0.5"
      },
      opts.headers || {}
    );

    const xhr = await Zotero.HTTP.request("GET", url, {
      headers,
      responseType: "arraybuffer",
      timeout,
      followRedirects: true,
      successCodes: false
    });

    const status = xhr.status || 0;
    const contentType = (xhr.getResponseHeader && xhr.getResponseHeader("Content-Type")) || "";
    const finalUrl = xhr.responseURL || url;
    const arrayBuffer = xhr.response;
    const bytes = arrayBuffer ? new Uint8Array(arrayBuffer) : new Uint8Array(0);

    return {
      ok: status >= 200 && status < 300,
      status,
      contentType,
      finalUrl,
      bytes
    };
  }

  /**
   * Download a candidate URL, validate it is a genuine PDF (with optional 1-hop HTML extraction),
   * and return { bytes, finalUrl, contentType } or null.
   */
  async function downloadAndValidatePdf(url, options) {
    const opts = options || {};
    const minSizeBytes = opts.minSizeBytes || 8192;
    const maxHtmlDepth = typeof opts.maxHtmlDepth === "number" ? opts.maxHtmlDepth : 1;
    const visited = opts._visited || new Set();

    if (!url || visited.has(url)) {
      return null;
    }
    visited.add(url);

    let res;
    try {
      res = await fetchBinary(url, opts);
    } catch (err) {
      Zotero.debug(`[PDFHarvester] HTTP error for ${url}: ${err}`);
      return null;
    }

    if (!res.ok || res.bytes.byteLength === 0) {
      return null;
    }

    // Direct PDF match
    if (isValidPdfBytes(res.bytes, minSizeBytes)) {
      return {
        bytes: res.bytes,
        finalUrl: res.finalUrl,
        contentType: res.contentType || "application/pdf",
        size: res.bytes.byteLength
      };
    }

    // If HTML response and depth allows, try extracting embedded PDF link
    const isHtml =
      /text\/html|application\/xhtml/i.test(res.contentType) ||
      (res.bytes.byteLength > 20 && res.bytes.byteLength < 3 * 1024 * 1024);

    if (isHtml && maxHtmlDepth > 0) {
      let html = "";
      try {
        const decoder = new TextDecoder("utf-8", { fatal: false });
        html = decoder.decode(res.bytes);
      } catch (_e) {
        return null;
      }

      const extractedUrls = extractPdfUrlsFromHtml(html, res.finalUrl, opts.customRegexList);
      const maxFollow = Math.min(extractedUrls.length, 4);
      for (let i = 0; i < maxFollow; i++) {
        const nextUrl = extractedUrls[i];
        if (visited.has(nextUrl)) continue;
        const childHeaders = Object.assign({}, opts.headers || {}, {
          Referer: res.finalUrl
        });
        const nested = await downloadAndValidatePdf(nextUrl, {
          timeout: opts.timeout,
          minSizeBytes,
          headers: childHeaders,
          maxHtmlDepth: maxHtmlDepth - 1,
          customRegexList: opts.customRegexList,
          _visited: visited
        });
        if (nested) {
          return nested;
        }
      }
    }

    return null;
  }

  /**
   * Check whether a Zotero item already has an existing valid PDF attachment on disk.
   */
  async function itemHasValidPdfAttachment(item) {
    try {
      const attachmentIDs = item.getAttachments ? item.getAttachments() : [];
      for (const attID of attachmentIDs) {
        const att = await Zotero.Items.getAsync(attID);
        if (!att || att.deleted) continue;
        if (att.attachmentContentType === "application/pdf") {
          const exists = await att.fileExists();
          if (exists) return true;
        }
      }
    } catch (e) {
      Zotero.debug(`[PDFHarvester] itemHasValidPdfAttachment error: ${e}`);
    }
    return false;
  }

  /**
   * Write validated PDF bytes to a temporary file and import into Zotero as child attachment.
   */
  async function attachPdfBytesToItem(item, bytes, filename, sourceName, sourceUrl) {
    const tempBase = Zotero.getTempDirectory().path;
    const subDir = PathUtils.join(tempBase, `pdfharvester_${Date.now()}_${Math.floor(Math.random() * 100000)}`);
    await IOUtils.makeDirectory(subDir, { ignoreExisting: true });
    const tempPath = PathUtils.join(subDir, filename);

    await IOUtils.write(tempPath, bytes);
    try {
      const attachment = await Zotero.Attachments.importFromFile({
        file: tempPath,
        parentItemID: item.id,
        title: filename,
        contentType: "application/pdf"
      });
      if (attachment && sourceUrl) {
        try {
          // Record source provenance in attachment note/title metadata if helpful without breaking title
          if (sourceName) {
            Zotero.debug(`[PDFHarvester] Attached PDF from [${sourceName}] (${sourceUrl}) -> attachment ${attachment.key}`);
          }
        } catch (_e) {
          // ignore
        }
      }
      return attachment;
    } finally {
      try {
        await IOUtils.remove(subDir, { recursive: true, ignoreAbsent: true });
      } catch (_e) {
        // ignore temp cleanup errors
      }
    }
  }

  ns.PdfValidator = {
    DEFAULT_USER_AGENT,
    isValidPdfBytes,
    decodeJsStringEscapes,
    resolveUrl,
    extractPdfUrlsFromHtml,
    fetchBinary,
    downloadAndValidatePdf,
    itemHasValidPdfAttachment,
    attachPdfBytesToItem
  };
})(this);
