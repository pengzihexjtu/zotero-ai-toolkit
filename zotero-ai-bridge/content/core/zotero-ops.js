/* global Zotero, IOUtils, PathUtils */
(function (root) {
  "use strict";

  const ns = (root.AIBridgeModules = root.AIBridgeModules || {});

  function getDefaultLibraryID(libraryID) {
    if (libraryID !== undefined && libraryID !== null && libraryID !== "") {
      return Number(libraryID);
    }
    try {
      const zp = Zotero.getActiveZoteroPane();
      if (zp && typeof zp.getSelectedLibraryID === "function") {
        const sid = zp.getSelectedLibraryID();
        if (sid) return sid;
      }
    } catch (_e) {
      // ignore
    }
    return Zotero.Libraries.userLibraryID;
  }

  async function resolveItem(keyOrID, libraryID) {
    if (keyOrID === undefined || keyOrID === null || keyOrID === "") {
      throw new Error("必须提供 itemKey 或 itemID");
    }
    if (typeof keyOrID === "number" || /^\d+$/.test(String(keyOrID))) {
      const byId = await Zotero.Items.getAsync(Number(keyOrID));
      if (byId) return byId;
    }
    const libID = getDefaultLibraryID(libraryID);
    const key = String(keyOrID).trim();
    const byKey = await Zotero.Items.getByLibraryAndKeyAsync(libID, key);
    if (byKey) return byKey;

    // Fallback search across all libraries
    for (const lib of Zotero.Libraries.getAll()) {
      const found = await Zotero.Items.getByLibraryAndKeyAsync(lib.libraryID, key);
      if (found) return found;
    }
    throw new Error(`未找到文献条目：${keyOrID}`);
  }

  async function resolveCollection(keyOrID, libraryID) {
    if (keyOrID === undefined || keyOrID === null || keyOrID === "") {
      throw new Error("必须提供 collectionKey 或 collectionID");
    }
    if (typeof keyOrID === "number" || /^\d+$/.test(String(keyOrID))) {
      const byId = Zotero.Collections.get(Number(keyOrID));
      if (byId) return byId;
    }
    const libID = getDefaultLibraryID(libraryID);
    const key = String(keyOrID).trim();
    const byKey = Zotero.Collections.getByLibraryAndKey(libID, key);
    if (byKey) return byKey;

    for (const lib of Zotero.Libraries.getAll()) {
      const found = Zotero.Collections.getByLibraryAndKey(lib.libraryID, key);
      if (found) return found;
    }
    throw new Error(`未找到分类/集合：${keyOrID}`);
  }

  function isDeleted(item) {
    return Boolean(!item || item.deleted || (typeof item.isTrashed === "function" && item.isTrashed()));
  }

  function safeField(item, name) {
    try {
      return item.getField(name) || "";
    } catch (_e) {
      return "";
    }
  }

  function formatCreators(item) {
    try {
      return (item.getCreators() || []).map((c) => ({
        firstName: c.firstName || "",
        lastName: c.lastName || "",
        name: c.name || "",
        creatorType: Zotero.CreatorTypes.getName(c.creatorTypeID) || "author"
      }));
    } catch (_e) {
      return [];
    }
  }

  function formatTags(item) {
    try {
      return (item.getTags() || []).map((t) => t.tag);
    } catch (_e) {
      return [];
    }
  }

  async function serializeAttachment(att) {
    let filePath = null;
    let exists = false;
    try {
      filePath = await att.getFilePathAsync();
      exists = filePath ? await att.fileExists() : false;
    } catch (_e) {
      // ignore
    }
    return {
      itemID: att.id,
      key: att.key,
      parentItemID: att.parentItemID || null,
      title: safeField(att, "title"),
      contentType: att.attachmentContentType || "",
      linkMode: att.attachmentLinkMode,
      url: safeField(att, "url"),
      filePath,
      fileExists: exists
    };
  }

  function serializeItemSummary(item) {
    const itemType = Zotero.ItemTypes.getName(item.itemTypeID);
    const attachmentIDs = item.isRegularItem() ? item.getAttachments() : [];
    const noteIDs = item.isRegularItem() ? item.getNotes() : [];
    const collectionKeys = (item.getCollections() || [])
      .map((cid) => {
        const c = Zotero.Collections.get(cid);
        return c ? c.key : null;
      })
      .filter(Boolean);

    return {
      itemID: item.id,
      key: item.key,
      libraryID: item.libraryID,
      itemType,
      title: safeField(item, "title"),
      creators: formatCreators(item),
      date: safeField(item, "date"),
      year: (safeField(item, "date").match(/\b(19|20)\d{2}\b/) || [""])[0],
      publicationTitle: safeField(item, "publicationTitle") || safeField(item, "proceedingsTitle") || safeField(item, "bookTitle"),
      DOI: safeField(item, "DOI"),
      url: safeField(item, "url"),
      tags: formatTags(item),
      collectionKeys,
      attachmentCount: attachmentIDs.length,
      noteCount: noteIDs.length,
      dateAdded: item.dateAdded,
      dateModified: item.dateModified
    };
  }

  async function serializeItemFull(item) {
    const base = serializeItemSummary(item);
    const fields = {};
    try {
      const fieldIDs = Zotero.ItemFields.getItemTypeFields(item.itemTypeID);
      for (const fid of fieldIDs) {
        const fname = Zotero.ItemFields.getName(fid);
        const val = safeField(item, fname);
        if (val) fields[fname] = val;
      }
    } catch (_e) {
      // ignore
    }

    const attachments = [];
    const notes = [];
    if (item.isRegularItem()) {
      for (const attID of item.getAttachments()) {
        const att = await Zotero.Items.getAsync(attID);
        if (att && !isDeleted(att)) {
          attachments.push(await serializeAttachment(att));
        }
      }
      for (const noteID of item.getNotes()) {
        const note = await Zotero.Items.getAsync(noteID);
        if (note && !isDeleted(note)) {
          notes.push({
            itemID: note.id,
            key: note.key,
            html: note.getNote(),
            tags: formatTags(note),
            dateModified: note.dateModified
          });
        }
      }
    }

    return Object.assign({}, base, {
      fields,
      attachments,
      notes,
      hasPdf: attachments.some((a) => a.contentType === "application/pdf" && a.fileExists)
    });
  }

  function escapeHtml(text) {
    return String(text || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function markdownToSimpleHtml(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed) return "<p></p>";
    if (/^<\s*(div|p|h[1-6]|ul|ol|blockquote|table)\b/i.test(trimmed)) {
      return trimmed;
    }
    const lines = trimmed.split(/\r?\n/);
    const htmlParts = [];
    let inList = false;
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        if (inList) {
          htmlParts.push("</ul>");
          inList = false;
        }
        continue;
      }
      const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        if (inList) {
          htmlParts.push("</ul>");
          inList = false;
        }
        const level = hMatch[1].length;
        htmlParts.push(`<h${level}>${escapeHtml(hMatch[2])}</h${level}>`);
        continue;
      }
      const liMatch = line.match(/^[-*]\s+(.+)$/);
      if (liMatch) {
        if (!inList) {
          htmlParts.push("<ul>");
          inList = true;
        }
        htmlParts.push(`<li>${escapeHtml(liMatch[1])}</li>`);
        continue;
      }
      if (inList) {
        htmlParts.push("</ul>");
        inList = false;
      }
      const formatted = escapeHtml(line)
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/`([^`]+)`/g, "<code>$1</code>");
      htmlParts.push(`<p>${formatted}</p>`);
    }
    if (inList) htmlParts.push("</ul>");
    return `<div class="zotero-note">${htmlParts.join("\n")}</div>`;
  }

  function normalizeCreatorsInput(creators) {
    if (!Array.isArray(creators)) return [];
    const out = [];
    for (const c of creators) {
      if (typeof c === "string") {
        const parts = c.trim().split(/\s+/);
        if (parts.length >= 2) {
          out.push({
            firstName: parts.slice(0, -1).join(" "),
            lastName: parts[parts.length - 1],
            creatorType: "author"
          });
        } else if (parts[0]) {
          out.push({ name: parts[0], creatorType: "author" });
        }
      } else if (c && typeof c === "object") {
        const entry = { creatorType: c.creatorType || "author" };
        if (c.name && !c.lastName) {
          entry.name = String(c.name);
        } else {
          entry.firstName = String(c.firstName || "");
          entry.lastName = String(c.lastName || c.name || "");
        }
        out.push(entry);
      }
    }
    return out;
  }

  function isValidPdfBytes(bytes) {
    if (!bytes || bytes.byteLength < 1024) return false;
    const limit = Math.min(bytes.byteLength - 5, 1024);
    for (let i = 0; i <= limit; i++) {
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

  async function fetchJsonSimple(url) {
    const xhr = await Zotero.HTTP.request("GET", url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Zotero-AI-Bridge/1.0"
      },
      timeout: 20000,
      followRedirects: true,
      successCodes: false
    });
    if (!xhr || xhr.status < 200 || xhr.status >= 300) {
      throw new Error(`HTTP ${xhr ? xhr.status : 0} from ${url}`);
    }
    return JSON.parse(xhr.responseText);
  }

  async function lookupIdentifierMetadata(identifier) {
    const raw = String(identifier || "").trim();
    if (!raw) throw new Error("标识符不能为空");

    // 1. DOI
    const doiMatch = raw.match(/(10\.\d{4,9}\/[^\s"'<>]+)/i);
    if (doiMatch) {
      const doi = doiMatch[1].replace(/[.,;)\]]+$/, "");
      const data = await fetchJsonSimple(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
      const m = data && data.message ? data.message : {};
      const typeMap = {
        "journal-article": "journalArticle",
        "proceedings-article": "conferencePaper",
        "book-chapter": "bookSection",
        book: "book",
        "posted-content": "preprint",
        dissertation: "thesis",
        report: "report"
      };
      const itemType = typeMap[m.type] || "journalArticle";
      const creators = (m.author || []).map((a) => ({
        firstName: a.given || "",
        lastName: a.family || a.name || "",
        creatorType: "author"
      }));
      const dateParts =
        (m.published && m.published["date-parts"] && m.published["date-parts"][0]) ||
        (m["published-print"] && m["published-print"]["date-parts"] && m["published-print"]["date-parts"][0]) ||
        (m["published-online"] && m["published-online"]["date-parts"] && m["published-online"]["date-parts"][0]) ||
        [];
      const dateStr = dateParts.join("-");
      const fields = {
        title: Array.isArray(m.title) ? m.title[0] : m.title || "",
        DOI: doi,
        url: m.URL || `https://doi.org/${doi}`,
        date: dateStr,
        volume: m.volume || "",
        issue: m.issue || "",
        pages: m.page || "",
        publisher: m.publisher || "",
        abstractNote: m.abstract ? String(m.abstract).replace(/<[^>]+>/g, "").trim() : ""
      };
      const container = Array.isArray(m["container-title"]) ? m["container-title"][0] : "";
      if (itemType === "journalArticle") fields.publicationTitle = container;
      else if (itemType === "conferencePaper") fields.proceedingsTitle = container;
      else if (itemType === "bookSection") fields.bookTitle = container;
      if (Array.isArray(m.ISSN) && m.ISSN[0]) fields.ISSN = m.ISSN[0];
      if (Array.isArray(m.ISBN) && m.ISBN[0]) fields.ISBN = m.ISBN[0];
      return { itemType, fields, creators, detectedType: "doi" };
    }

    // 2. arXiv ID
    const arxivMatch = raw.match(/(?:arxiv:\s*|arxiv\.org\/(?:abs|pdf)\/)?(\d{4}\.\d{4,5}(?:v\d+)?)/i);
    if (arxivMatch) {
      const arxivId = arxivMatch[1];
      const xhr = await Zotero.HTTP.request(
        "GET",
        `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(arxivId)}`,
        { timeout: 20000, successCodes: false }
      );
      if (!xhr || xhr.status < 200 || xhr.status >= 300) {
        throw new Error(`arXiv 查询失败: HTTP ${xhr ? xhr.status : 0}`);
      }
      const xml = xhr.responseText || "";
      const entry = (xml.match(/<entry>([\s\S]*?)<\/entry>/i) || [])[1] || "";
      if (!entry) throw new Error(`未在 arXiv 找到 ${arxivId}`);
      const title = ((entry.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || "").replace(/\s+/g, " ").trim();
      const summary = ((entry.match(/<summary>([\s\S]*?)<\/summary>/i) || [])[1] || "").replace(/\s+/g, " ").trim();
      const published = ((entry.match(/<published>([^<]+)<\/published>/i) || [])[1] || "").slice(0, 10);
      const creators = [];
      const authorRe = /<author>\s*<name>([^<]+)<\/name>/gi;
      let am;
      while ((am = authorRe.exec(entry)) !== null) {
        const parts = am[1].trim().split(/\s+/);
        creators.push({
          firstName: parts.slice(0, -1).join(" "),
          lastName: parts[parts.length - 1] || am[1].trim(),
          creatorType: "author"
        });
      }
      return {
        itemType: "preprint",
        fields: {
          title,
          abstractNote: summary,
          date: published,
          url: `https://arxiv.org/abs/${arxivId}`,
          repository: "arXiv",
          archiveID: `arXiv:${arxivId}`,
          DOI: `10.48550/arXiv.${arxivId.replace(/v\d+$/i, "")}`,
          extra: `arXiv: ${arxivId}`
        },
        creators,
        detectedType: "arxiv"
      };
    }

    // 3. PMID
    const pmidMatch = raw.match(/^(?:pmid:\s*)?(\d{5,10})$/i);
    if (pmidMatch) {
      const pmid = pmidMatch[1];
      const data = await fetchJsonSimple(
        `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${pmid}&retmode=json`
      );
      const rec = data && data.result && data.result[pmid];
      if (!rec) throw new Error(`未在 PubMed 找到 PMID ${pmid}`);
      const doiObj = (rec.articleids || []).find((x) => x.idtype === "doi");
      const pmcObj = (rec.articleids || []).find((x) => x.idtype === "pmc");
      const creators = (rec.authors || []).map((a) => {
        const parts = String(a.name || "").split(/\s+/);
        return {
          lastName: parts[0] || a.name || "",
          firstName: parts.slice(1).join(" "),
          creatorType: "author"
        };
      });
      const extraLines = [`PMID: ${pmid}`];
      if (pmcObj && pmcObj.value) extraLines.push(`PMCID: ${pmcObj.value}`);
      return {
        itemType: "journalArticle",
        fields: {
          title: rec.title || "",
          publicationTitle: rec.fulljournalname || rec.source || "",
          date: rec.pubdate || "",
          volume: rec.volume || "",
          issue: rec.issue || "",
          pages: rec.pages || "",
          DOI: doiObj ? doiObj.value : "",
          url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
          extra: extraLines.join("\n")
        },
        creators,
        detectedType: "pmid"
      };
    }

    // 4. ISBN
    const isbnClean = raw.replace(/^(?:isbn[:\s]*)/i, "").replace(/[-\s]/g, "");
    if (/^(97[89])?\d{9}[\dXx]$/.test(isbnClean)) {
      const data = await fetchJsonSimple(
        `https://openlibrary.org/api/books?bibkeys=ISBN:${isbnClean}&format=json&jscmd=data`
      );
      const book = data && data[`ISBN:${isbnClean}`];
      if (!book) throw new Error(`未找到 ISBN ${isbnClean} 的图书元数据`);
      const creators = (book.authors || []).map((a) => {
        const parts = String(a.name || "").split(/\s+/);
        return {
          firstName: parts.slice(0, -1).join(" "),
          lastName: parts[parts.length - 1] || a.name || "",
          creatorType: "author"
        };
      });
      return {
        itemType: "book",
        fields: {
          title: book.title || "",
          ISBN: isbnClean,
          date: book.publish_date || "",
          publisher: book.publishers && book.publishers[0] ? book.publishers[0].name : "",
          numPages: book.number_of_pages ? String(book.number_of_pages) : "",
          url: book.url || ""
        },
        creators,
        detectedType: "isbn"
      };
    }

    throw new Error(`无法识别标识符类型（支持 DOI / arXiv ID / PMID / ISBN）：${raw}`);
  }

  function formatBibTeX(item) {
    const type = Zotero.ItemTypes.getName(item.itemTypeID);
    const bibTypeMap = {
      journalArticle: "article",
      book: "book",
      bookSection: "incollection",
      conferencePaper: "inproceedings",
      thesis: "phdthesis",
      preprint: "misc",
      report: "techreport",
      webpage: "misc"
    };
    const bibType = bibTypeMap[type] || "misc";
    const creators = formatCreators(item);
    const firstLast = (creators[0] && (creators[0].lastName || creators[0].name) || "ref")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    const year = (safeField(item, "date").match(/\b(19|20)\d{2}\b/) || ["nd"])[0];
    const citeKey = `${firstLast}${year}_${item.key}`;

    const pairs = [];
    const add = (k, v) => {
      if (v) pairs.push(`  ${k} = {${String(v).replace(/[{}]/g, "")}}`);
    };
    add("title", safeField(item, "title"));
    if (creators.length > 0) {
      add(
        "author",
        creators
          .map((c) => (c.lastName ? `${c.lastName}, ${c.firstName}`.replace(/,\s*$/, "") : c.name))
          .join(" and ")
      );
    }
    add("year", year === "nd" ? "" : year);
    add("journal", safeField(item, "publicationTitle"));
    add("booktitle", safeField(item, "proceedingsTitle") || safeField(item, "bookTitle"));
    add("volume", safeField(item, "volume"));
    add("number", safeField(item, "issue"));
    add("pages", safeField(item, "pages"));
    add("publisher", safeField(item, "publisher"));
    add("doi", safeField(item, "DOI"));
    add("url", safeField(item, "url"));
    return `@${bibType}{${citeKey},\n${pairs.join(",\n")}\n}`;
  }

  function formatRIS(item) {
    const type = Zotero.ItemTypes.getName(item.itemTypeID);
    const risMap = {
      journalArticle: "JOUR",
      book: "BOOK",
      bookSection: "CHAP",
      conferencePaper: "CONF",
      thesis: "THES",
      preprint: "GEN"
    };
    const lines = [`TY  - ${risMap[type] || "GEN"}`];
    const title = safeField(item, "title");
    if (title) lines.push(`TI  - ${title}`);
    for (const c of formatCreators(item)) {
      lines.push(`AU  - ${c.lastName ? `${c.lastName}, ${c.firstName}`.replace(/,\s*$/, "") : c.name}`);
    }
    const pub = safeField(item, "publicationTitle") || safeField(item, "proceedingsTitle") || safeField(item, "bookTitle");
    if (pub) lines.push(`JO  - ${pub}`);
    const date = safeField(item, "date");
    if (date) lines.push(`PY  - ${(date.match(/\b(19|20)\d{2}\b/) || [date])[0]}`);
    if (safeField(item, "volume")) lines.push(`VL  - ${safeField(item, "volume")}`);
    if (safeField(item, "issue")) lines.push(`IS  - ${safeField(item, "issue")}`);
    if (safeField(item, "pages")) lines.push(`SP  - ${safeField(item, "pages")}`);
    if (safeField(item, "DOI")) lines.push(`DO  - ${safeField(item, "DOI")}`);
    if (safeField(item, "url")) lines.push(`UR  - ${safeField(item, "url")}`);
    if (safeField(item, "abstractNote")) lines.push(`AB  - ${safeField(item, "abstractNote")}`);
    lines.push("ER  - ");
    return lines.join("\n");
  }

  function formatCSL(item) {
    const year = (safeField(item, "date").match(/\b(19|20)\d{2}\b/) || [""])[0];
    return {
      id: item.key,
      type: Zotero.ItemTypes.getName(item.itemTypeID) === "journalArticle" ? "article-journal" : "document",
      title: safeField(item, "title"),
      author: formatCreators(item).map((c) => (c.name ? { literal: c.name } : { family: c.lastName, given: c.firstName })),
      "container-title": safeField(item, "publicationTitle") || safeField(item, "proceedingsTitle") || safeField(item, "bookTitle"),
      volume: safeField(item, "volume") || undefined,
      issue: safeField(item, "issue") || undefined,
      page: safeField(item, "pages") || undefined,
      DOI: safeField(item, "DOI") || undefined,
      URL: safeField(item, "url") || undefined,
      issued: year ? { "date-parts": [[Number(year)]] } : undefined
    };
  }

  function setRemarkInExtra(existingExtra, remarkText) {
    const lines = String(existingExtra || "")
      .split(/\r?\n/)
      .filter((l) => !/^remark\s*:/i.test(l.trim()));
    const cleanRemark = String(remarkText || "").trim();
    if (cleanRemark) {
      lines.unshift(`remark: ${cleanRemark}`);
    }
    return lines.filter((l, idx) => l.trim() !== "" || (idx > 0 && idx < lines.length - 1)).join("\n").trim();
  }

  function detectHeadingNearOffset(pageText, matchIndex) {
    const before = pageText.slice(Math.max(0, matchIndex - 1200), matchIndex);
    const lines = before.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (
        line.length >= 3 &&
        line.length <= 90 &&
        (/^(\d+(?:\.\d+)*\.?\s+|[IVX]+\.\s+|Abstract|Introduction|Methods|Materials and Methods|Results|Discussion|Conclusion|References|摘要|引言|方法|实验|结果|讨论|结论)/i.test(
          line
        ) ||
          /^[A-Z][A-Z0-9\s\-:]{3,60}$/.test(line))
      ) {
        return line;
      }
    }
    return "";
  }

  async function extractAttachmentFullText(att) {
    let text = "";
    let totalPages = null;
    let indexedPages = null;

    // 1. Try reading Zotero's existing fulltext cache file (.zotero-ft-cache)
    async function tryReadCacheFile() {
      if (Zotero.Fulltext && typeof Zotero.Fulltext.getItemCacheFile === "function") {
        const cacheFile = Zotero.Fulltext.getItemCacheFile(att);
        if (cacheFile && cacheFile.path && (await IOUtils.exists(cacheFile.path))) {
          return await IOUtils.readUTF8(cacheFile.path);
        }
      }
      return "";
    }

    try {
      text = await tryReadCacheFile();
    } catch (_e) {
      text = "";
    }

    // 2. If empty, try Zotero 7-10 PDFWorker.getFullText(itemID)
    if (!text && Zotero.PDFWorker && typeof Zotero.PDFWorker.getFullText === "function") {
      try {
        const workerRes = await Zotero.PDFWorker.getFullText(att.id);
        if (typeof workerRes === "string") {
          text = workerRes;
        } else if (workerRes && typeof workerRes.text === "string") {
          text = workerRes.text;
          if (workerRes.totalPages) totalPages = Number(workerRes.totalPages);
        } else if (workerRes && Array.isArray(workerRes.pages)) {
          totalPages = workerRes.pages.length;
          text = workerRes.pages.map((p) => (typeof p === "string" ? p : p && p.text ? p.text : "")).join("\f");
        }
      } catch (e) {
        Zotero.debug(`[AIBridge] PDFWorker.getFullText fallback error: ${e}`);
      }
    }

    // 3. Fallback: trigger Zotero.Fulltext.indexItems and re-read cache
    if (!text && Zotero.Fulltext && typeof Zotero.Fulltext.indexItems === "function") {
      try {
        await Zotero.Fulltext.indexItems([att.id], { complete: true });
        text = await tryReadCacheFile();
      } catch (e) {
        Zotero.debug(`[AIBridge] Fulltext.indexItems fallback error: ${e}`);
      }
    }

    // 4. Legacy getItemContent fallback if present
    if (!text && Zotero.Fulltext && typeof Zotero.Fulltext.getItemContent === "function") {
      try {
        const legacy = await Zotero.Fulltext.getItemContent(att.id);
        if (legacy && legacy.content) {
          text = String(legacy.content);
          indexedPages = legacy.indexedPages || null;
          totalPages = legacy.totalPages || totalPages;
        }
      } catch (_e) {
        // ignore
      }
    }

    if (!totalPages && text) {
      totalPages = text.includes("\f") ? text.split("\f").length : null;
    }
    return { content: text || "", totalPages, indexedPages };
  }

  function escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  // ==================== TOOL DEFINITIONS & HANDLERS ====================

  const TOOLS = [
    // --- 1. Status & UI Control ---
    {
      name: "get_zotero_status",
      permission: "read",
      description: "获取 Zotero 运行状态、版本号、当前活动文库/分类、选中条目数量、权限配置以及 PDF Harvester 联动插件状态。",
      inputSchema: { type: "object", properties: {} },
      handler: async () => {
        const zp = Zotero.getActiveZoteroPane();
        const selectedCol = zp && zp.getSelectedCollection ? zp.getSelectedCollection() : null;
        const selectedItems = zp && zp.getSelectedItems ? zp.getSelectedItems() : [];
        return {
          zoteroVersion: Zotero.version,
          bridgeVersion: "1.1.0",
          endpointBaseUrl: ns.Auth.getBaseUrl(),
          pdfHarvesterInstalled: Boolean(Zotero.PDFHarvester),
          pdfHarvesterVersion: Zotero.PDFHarvester ? Zotero.PDFHarvester.version : null,
          permissions: {
            allowRead: ns.Auth.getConfig().allowRead,
            allowWrite: ns.Auth.getConfig().allowWrite,
            allowDelete: ns.Auth.getConfig().allowDelete
          },
          activeLibraryID: zp && zp.getSelectedLibraryID ? zp.getSelectedLibraryID() : Zotero.Libraries.userLibraryID,
          activeCollection: selectedCol ? { id: selectedCol.id, key: selectedCol.key, name: selectedCol.name } : null,
          selectedItemCount: selectedItems.length,
          selectedItemKeys: selectedItems.slice(0, 50).map((it) => it.key)
        };
      }
    },
    {
      name: "get_selected_items",
      permission: "read",
      description: "获取 Zotero 主界面当前高亮选中的文献条目详情（包含字段、标签、附件、笔记）。",
      inputSchema: {
        type: "object",
        properties: {
          full: { type: "boolean", description: "是否返回完整字段与子笔记/附件（默认 true）" }
        }
      },
      handler: async (args) => {
        const zp = Zotero.getActiveZoteroPane();
        const items = zp && zp.getSelectedItems ? zp.getSelectedItems() : [];
        const full = args.full !== false;
        const serialized = [];
        for (const it of items) {
          serialized.push(full ? await serializeItemFull(it) : serializeItemSummary(it));
        }
        return { count: serialized.length, items: serialized };
      }
    },
    {
      name: "select_items",
      permission: "write",
      description: "直接控制 Zotero 界面选中并定位高亮到指定的文献条目。",
      inputSchema: {
        type: "object",
        properties: {
          itemKeys: { type: "array", items: { type: "string" }, description: "要选中的条目 key 或 itemID 列表" },
          libraryID: { type: "number" }
        },
        required: ["itemKeys"]
      },
      handler: async (args) => {
        const zp = Zotero.getActiveZoteroPane();
        if (!zp) throw new Error("未找到活动的 Zotero 主窗口");
        const ids = [];
        for (const k of args.itemKeys || []) {
          const it = await resolveItem(k, args.libraryID);
          ids.push(it.id);
        }
        if (ids.length === 0) throw new Error("itemKeys 不能为空");
        await zp.selectItems(ids);
        return { selectedCount: ids.length, itemIDs: ids };
      }
    },
    {
      name: "select_collection",
      permission: "write",
      description: "直接控制 Zotero 左侧栏切换到指定分类/集合（若不传 collectionKey 则切回“我的文库”根目录）。",
      inputSchema: {
        type: "object",
        properties: {
          collectionKey: { type: "string", description: "目标分类 key 或 ID，留空则切回文库根目录" },
          libraryID: { type: "number" }
        }
      },
      handler: async (args) => {
        const zp = Zotero.getActiveZoteroPane();
        if (!zp || !zp.collectionsView) throw new Error("未找到活动的 Zotero 分类视图");
        if (!args.collectionKey) {
          const libID = getDefaultLibraryID(args.libraryID);
          if (typeof zp.collectionsView.selectLibrary === "function") {
            await zp.collectionsView.selectLibrary(libID);
          } else {
            zp.collectionsView.selectTreeRowByID(`L${libID}`);
          }
          return { selected: "library", libraryID: libID };
        }
        const col = await resolveCollection(args.collectionKey, args.libraryID);
        if (typeof zp.collectionsView.selectCollection === "function") {
          await zp.collectionsView.selectCollection(col.id);
        } else {
          zp.collectionsView.selectTreeRowByID(`C${col.id}`);
        }
        return { selected: "collection", collectionID: col.id, key: col.key, name: col.name };
      }
    },
    {
      name: "open_pdf_in_reader",
      permission: "write",
      description: "在 Zotero 内置 PDF 阅读器中直接打开指定文献的 PDF 附件（支持指定跳转页码）。",
      inputSchema: {
        type: "object",
        properties: {
          itemKey: { type: "string", description: "父文献条目或 PDF 附件的 key / itemID" },
          page: { type: "number", description: "可选：跳转页码（从 1 开始）" },
          libraryID: { type: "number" }
        },
        required: ["itemKey"]
      },
      handler: async (args) => {
        const item = await resolveItem(args.itemKey, args.libraryID);
        let pdfAtt = null;
        if (item.isAttachment() && item.attachmentContentType === "application/pdf") {
          pdfAtt = item;
        } else if (item.isRegularItem()) {
          for (const attID of item.getAttachments()) {
            const att = await Zotero.Items.getAsync(attID);
            if (att && !isDeleted(att) && att.attachmentContentType === "application/pdf" && (await att.fileExists())) {
              pdfAtt = att;
              break;
            }
          }
        }
        if (!pdfAtt) throw new Error("该条目没有可用的本地 PDF 附件");
        const location = args.page ? { pageIndex: Math.max(0, Number(args.page) - 1) } : undefined;
        await Zotero.Reader.open(pdfAtt.id, location);
        return { opened: true, attachmentKey: pdfAtt.key, attachmentID: pdfAtt.id, page: args.page || 1 };
      }
    },

    // --- 2. Libraries & Collections ---
    {
      name: "list_libraries",
      permission: "read",
      description: "列出 Zotero 中所有文库（个人库和群组库）。",
      inputSchema: { type: "object", properties: {} },
      handler: async () => {
        const libs = Zotero.Libraries.getAll().map((lib) => ({
          libraryID: lib.libraryID,
          name: lib.name,
          libraryType: lib.libraryType,
          editable: lib.editable
        }));
        return { count: libs.length, libraries: libs };
      }
    },
    {
      name: "list_collections",
      permission: "read",
      description: "列出指定文库的所有分类/集合（包含层级父子关系及每个分类的条目数量）。",
      inputSchema: {
        type: "object",
        properties: {
          libraryID: { type: "number", description: "可选，默认当前文库" }
        }
      },
      handler: async (args) => {
        const libID = getDefaultLibraryID(args.libraryID);
        const cols = Zotero.Collections.getByLibrary(libID, true) || [];
        const formatted = cols.map((c) => {
          const parent = c.parentID ? Zotero.Collections.get(c.parentID) : null;
          return {
            collectionID: c.id,
            key: c.key,
            name: c.name,
            parentID: c.parentID || null,
            parentKey: parent ? parent.key : null,
            itemCount: c.getChildItems(true).length
          };
        });
        return { libraryID: libID, count: formatted.length, collections: formatted };
      }
    },
    {
      name: "create_collection",
      permission: "write",
      description: "在 Zotero 文库中新建分类/集合（支持指定父分类创建子文件夹）。",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "新分类名称" },
          parentCollectionKey: { type: "string", description: "可选：父分类 key 或 ID" },
          libraryID: { type: "number" }
        },
        required: ["name"]
      },
      handler: async (args) => {
        const libID = getDefaultLibraryID(args.libraryID);
        const col = new Zotero.Collection();
        col.libraryID = libID;
        col.name = String(args.name).trim();
        if (args.parentCollectionKey) {
          const parent = await resolveCollection(args.parentCollectionKey, libID);
          col.parentID = parent.id;
        }
        await col.saveTx();
        return { collectionID: col.id, key: col.key, name: col.name, parentID: col.parentID || null };
      }
    },
    {
      name: "update_collection",
      permission: "write",
      description: "重命名分类或移动分类到另一个父分类下（parentCollectionKey 传空字符串移到顶层）。",
      inputSchema: {
        type: "object",
        properties: {
          collectionKey: { type: "string", description: "目标分类 key 或 ID" },
          name: { type: "string", description: "新名称（可选）" },
          parentCollectionKey: { type: "string", description: "新父分类 key（传 \"\" 移至顶层，不传则不改）" },
          libraryID: { type: "number" }
        },
        required: ["collectionKey"]
      },
      handler: async (args) => {
        const col = await resolveCollection(args.collectionKey, args.libraryID);
        if (args.name !== undefined && String(args.name).trim()) {
          col.name = String(args.name).trim();
        }
        if (args.parentCollectionKey !== undefined) {
          if (args.parentCollectionKey === "" || args.parentCollectionKey === null) {
            col.parentID = false;
          } else {
            const parent = await resolveCollection(args.parentCollectionKey, col.libraryID);
            col.parentID = parent.id;
          }
        }
        await col.saveTx();
        return { collectionID: col.id, key: col.key, name: col.name, parentID: col.parentID || null };
      }
    },
    {
      name: "delete_collection",
      permission: "delete",
      description: "删除指定分类（默认只删除分类不删文献，传 deleteItems: true 才会连同分类内文献移入回收站）。",
      inputSchema: {
        type: "object",
        properties: {
          collectionKey: { type: "string", description: "要删除的分类 key 或 ID" },
          deleteItems: { type: "boolean", description: "是否同时把分类下条目移入回收站（默认 false）" },
          libraryID: { type: "number" }
        },
        required: ["collectionKey"]
      },
      handler: async (args) => {
        const col = await resolveCollection(args.collectionKey, args.libraryID);
        const key = col.key;
        const name = col.name;
        await col.eraseTx({ deleteItems: Boolean(args.deleteItems) });
        return { deleted: true, key, name, deletedItems: Boolean(args.deleteItems) };
      }
    },

    // --- 3. Search & Read ---
    {
      name: "search_items",
      permission: "read",
      description: "多维度高级检索文献：支持关键词、标题、作者、DOI、标签、条目类型、分类、年份区间、是否有 PDF 附件以及分页排序。",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "综合关键词（匹配标题/作者/期刊/摘要/DOI/标签）" },
          title: { type: "string" },
          author: { type: "string" },
          doi: { type: "string" },
          tag: { type: "string" },
          itemType: { type: "string", description: "如 journalArticle, book, conferencePaper, preprint" },
          collectionKey: { type: "string", description: "限定在指定分类中检索" },
          yearFrom: { type: "number" },
          yearTo: { type: "number" },
          hasPdf: { type: "boolean", description: "true=仅返回有 PDF 的文献，false=仅返回缺 PDF 的文献" },
          sortBy: { type: "string", enum: ["dateAdded", "dateModified", "year", "title"], description: "排序字段（默认 dateAdded）" },
          sortOrder: { type: "string", enum: ["desc", "asc"], description: "排序方向（默认 desc）" },
          limit: { type: "number", description: "返回条数上限（默认 30，最大 200）" },
          offset: { type: "number", description: "分页偏移量（默认 0）" },
          libraryID: { type: "number" }
        }
      },
      handler: async (args) => {
        const libID = getDefaultLibraryID(args.libraryID);
        let items;
        if (args.collectionKey) {
          const col = await resolveCollection(args.collectionKey, libID);
          items = col.getChildItems() || [];
        } else {
          items = await Zotero.Items.getAll(libID, true, false);
        }

        const q = String(args.query || "").trim().toLowerCase();
        const titleFilter = String(args.title || "").trim().toLowerCase();
        const authorFilter = String(args.author || "").trim().toLowerCase();
        const doiFilter = String(args.doi || "").trim().toLowerCase();
        const tagFilter = String(args.tag || "").trim().toLowerCase();
        const typeFilter = String(args.itemType || "").trim();

        const filtered = [];
        for (const it of items) {
          if (!it || !it.isRegularItem || !it.isRegularItem() || isDeleted(it)) continue;
          const summary = serializeItemSummary(it);

          if (typeFilter && summary.itemType !== typeFilter) continue;
          if (titleFilter && !summary.title.toLowerCase().includes(titleFilter)) continue;
          if (doiFilter && !summary.DOI.toLowerCase().includes(doiFilter)) continue;
          if (tagFilter && !summary.tags.some((t) => t.toLowerCase().includes(tagFilter))) continue;
          if (authorFilter) {
            const authorBlob = summary.creators.map((c) => `${c.firstName} ${c.lastName} ${c.name}`).join(" ").toLowerCase();
            if (!authorBlob.includes(authorFilter)) continue;
          }
          if (args.yearFrom && (!summary.year || Number(summary.year) < Number(args.yearFrom))) continue;
          if (args.yearTo && (!summary.year || Number(summary.year) > Number(args.yearTo))) continue;

          if (q) {
            const haystack = [
              summary.title,
              summary.publicationTitle,
              summary.DOI,
              safeField(it, "abstractNote"),
              summary.tags.join(" "),
              summary.creators.map((c) => `${c.firstName} ${c.lastName} ${c.name}`).join(" ")
            ]
              .join(" ")
              .toLowerCase();
            if (!haystack.includes(q)) continue;
          }

          if (typeof args.hasPdf === "boolean") {
            let foundPdf = false;
            for (const attID of it.getAttachments()) {
              const att = await Zotero.Items.getAsync(attID);
              if (att && !isDeleted(att) && att.attachmentContentType === "application/pdf" && (await att.fileExists())) {
                foundPdf = true;
                break;
              }
            }
            if (foundPdf !== args.hasPdf) continue;
            summary.hasPdf = foundPdf;
          }

          filtered.push(summary);
        }

        const sortBy = args.sortBy || "dateAdded";
        const dir = args.sortOrder === "asc" ? 1 : -1;
        filtered.sort((a, b) => {
          const va = String(a[sortBy] || "");
          const vb = String(b[sortBy] || "");
          return va.localeCompare(vb) * dir;
        });

        const offset = Math.max(0, Number(args.offset) || 0);
        const limit = Math.min(200, Math.max(1, Number(args.limit) || 30));
        return {
          totalMatched: filtered.length,
          offset,
          limit,
          items: filtered.slice(offset, offset + limit)
        };
      }
    },
    {
      name: "get_item",
      permission: "read",
      description: "获取单篇文献的完整元数据、创作者、标签、所属分类、子笔记 HTML 及所有附件（含本地文件路径）。",
      inputSchema: {
        type: "object",
        properties: {
          itemKey: { type: "string", description: "条目 key 或 itemID" },
          libraryID: { type: "number" }
        },
        required: ["itemKey"]
      },
      handler: async (args) => {
        const item = await resolveItem(args.itemKey, args.libraryID);
        return await serializeItemFull(item);
      }
    },
    {
      name: "get_item_fulltext",
      permission: "read",
      description: "提取文献 PDF 附件的纯文本全文内容（调用 Zotero 内置全文索引，支持 offset 与 maxChars 分段读取）。",
      inputSchema: {
        type: "object",
        properties: {
          itemKey: { type: "string", description: "文献条目或 PDF 附件的 key / itemID" },
          offset: { type: "number", description: "字符起始偏移量（默认 0）" },
          maxChars: { type: "number", description: "单次返回最大字符数（默认 15000，最大 100000）" },
          libraryID: { type: "number" }
        },
        required: ["itemKey"]
      },
      handler: async (args) => {
        const item = await resolveItem(args.itemKey, args.libraryID);
        let targetAtt = null;
        if (item.isAttachment()) {
          targetAtt = item;
        } else if (item.isRegularItem()) {
          for (const attID of item.getAttachments()) {
            const att = await Zotero.Items.getAsync(attID);
            if (att && !isDeleted(att) && att.attachmentContentType === "application/pdf" && (await att.fileExists())) {
              targetAtt = att;
              break;
            }
          }
        }
        if (!targetAtt) {
          throw new Error("该条目没有可用的本地 PDF 附件");
        }

        const contentObj = await extractAttachmentFullText(targetAtt);
        const fullText = contentObj && contentObj.content ? String(contentObj.content) : "";
        const offset = Math.max(0, Number(args.offset) || 0);
        const maxChars = Math.min(100000, Math.max(500, Number(args.maxChars) || 15000));
        return {
          itemKey: item.key,
          attachmentKey: targetAtt.key,
          totalChars: fullText.length,
          indexedPages: contentObj ? contentObj.indexedPages : null,
          totalPages: contentObj ? contentObj.totalPages : null,
          offset,
          returnedChars: Math.min(maxChars, Math.max(0, fullText.length - offset)),
          hasMore: offset + maxChars < fullText.length,
          text: fullText.slice(offset, offset + maxChars)
        };
      }
    },
    {
      name: "list_tags",
      permission: "read",
      description: "列出文库中所有标签及使用频次。",
      inputSchema: {
        type: "object",
        properties: {
          prefix: { type: "string", description: "可选：按前缀过滤标签" },
          limit: { type: "number", description: "返回数量上限（默认 200）" },
          libraryID: { type: "number" }
        }
      },
      handler: async (args) => {
        const libID = getDefaultLibraryID(args.libraryID);
        const items = await Zotero.Items.getAll(libID, false, false);
        const counts = new Map();
        const prefix = String(args.prefix || "").toLowerCase();
        for (const it of items) {
          if (!it || isDeleted(it)) continue;
          for (const t of formatTags(it)) {
            if (prefix && !t.toLowerCase().startsWith(prefix)) continue;
            counts.set(t, (counts.get(t) || 0) + 1);
          }
        }
        const sorted = Array.from(counts.entries())
          .map(([tag, count]) => ({ tag, count }))
          .sort((a, b) => b.count - a.count);
        const limit = Math.min(1000, Math.max(1, Number(args.limit) || 200));
        return { totalTags: sorted.length, tags: sorted.slice(0, limit) };
      }
    },
    {
      name: "list_item_types_and_fields",
      permission: "read",
      description: "查询 Zotero 支持的所有文献条目类型，或查看某一种条目类型合法的字段名列表。",
      inputSchema: {
        type: "object",
        properties: {
          itemType: { type: "string", description: "可选：指定类型（如 journalArticle）则返回其可用字段与创作者类型" }
        }
      },
      handler: async (args) => {
        if (args.itemType) {
          const typeID = Zotero.ItemTypes.getID(args.itemType);
          if (!typeID) throw new Error(`未知的条目类型：${args.itemType}`);
          const fields = Zotero.ItemFields.getItemTypeFields(typeID).map((fid) => Zotero.ItemFields.getName(fid));
          const creatorTypes = Zotero.CreatorTypes.getTypesForItemType(typeID).map((ct) => ct.name);
          return { itemType: args.itemType, fields, creatorTypes };
        }
        const types = Zotero.ItemTypes.getTypes().map((t) => ({ name: t.name, id: t.id }));
        return { count: types.length, itemTypes: types };
      }
    },

    // --- 4. Item Creation & Editing ---
    {
      name: "create_item",
      permission: "write",
      description: "在 Zotero 中插入一篇新文献条目（支持完整元数据字段、创作者、标签、目标分类与 DOI 去重检查）。",
      inputSchema: {
        type: "object",
        properties: {
          itemType: { type: "string", description: "条目类型（如 journalArticle, book, conferencePaper, preprint, webpage）" },
          fields: { type: "object", description: "字段键值对，如 { title, date, DOI, publicationTitle, abstractNote, url, volume, issue, pages }" },
          creators: {
            type: "array",
            description: "作者列表，每项为 { firstName, lastName, creatorType } 或字符串姓名",
            items: { type: ["object", "string"] }
          },
          tags: { type: "array", items: { type: "string" } },
          collectionKeys: { type: "array", items: { type: "string" }, description: "创建后加入的分类 key 列表" },
          skipIfDoiExists: { type: "boolean", description: "若文库已存在相同 DOI 则跳过创建直接返回已有条目（默认 false）" },
          libraryID: { type: "number" }
        },
        required: ["itemType", "fields"]
      },
      handler: async (args) => {
        const libID = getDefaultLibraryID(args.libraryID);
        const typeID = Zotero.ItemTypes.getID(args.itemType);
        if (!typeID) throw new Error(`无效的 itemType：${args.itemType}`);

        const doi = args.fields && args.fields.DOI ? String(args.fields.DOI).trim().toLowerCase() : "";
        if (args.skipIfDoiExists && doi) {
          const existingAll = await Zotero.Items.getAll(libID, true, false);
          for (const ex of existingAll) {
            if (ex.isRegularItem() && safeField(ex, "DOI").toLowerCase() === doi) {
              return { created: false, duplicate: true, item: await serializeItemFull(ex) };
            }
          }
        }

        const item = new Zotero.Item(args.itemType);
        item.libraryID = libID;
        const skippedFields = [];
        for (const [k, v] of Object.entries(args.fields || {})) {
          if (v === undefined || v === null || v === "") continue;
          try {
            item.setField(k, String(v));
          } catch (_e) {
            skippedFields.push(k);
          }
        }
        if (Array.isArray(args.creators) && args.creators.length > 0) {
          item.setCreators(normalizeCreatorsInput(args.creators));
        }
        if (Array.isArray(args.tags) && args.tags.length > 0) {
          item.setTags(args.tags.map((t) => ({ tag: String(t) })));
        }
        if (Array.isArray(args.collectionKeys) && args.collectionKeys.length > 0) {
          const colIDs = [];
          for (const ck of args.collectionKeys) {
            const c = await resolveCollection(ck, libID);
            colIDs.push(c.id);
          }
          item.setCollections(colIDs);
        }
        await item.saveTx();
        return { created: true, skippedFields, item: await serializeItemFull(item) };
      }
    },
    {
      name: "create_item_by_identifier",
      permission: "write",
      description: "通过 DOI / arXiv ID / PMID / ISBN 自动联网抓取完整文献元数据并插入 Zotero，可选放入分类、加标签，并一步自动抓取全文 PDF！",
      inputSchema: {
        type: "object",
        properties: {
          identifier: { type: "string", description: "DOI、arXiv ID、PMID 或 ISBN" },
          collectionKeys: { type: "array", items: { type: "string" } },
          tags: { type: "array", items: { type: "string" } },
          skipIfDoiExists: { type: "boolean", description: "默认 true：避免重复插入相同 DOI" },
          autoFetchPdf: { type: "boolean", description: "插入后是否立即调用多渠道 PDF 获取（默认 false）" },
          libraryID: { type: "number" }
        },
        required: ["identifier"]
      },
      handler: async (args) => {
        const meta = await lookupIdentifierMetadata(args.identifier);
        const createTool = TOOL_MAP.get("create_item");
        const createdRes = await createTool.handler({
          itemType: meta.itemType,
          fields: meta.fields,
          creators: meta.creators,
          tags: args.tags || [],
          collectionKeys: args.collectionKeys || [],
          skipIfDoiExists: args.skipIfDoiExists !== false,
          libraryID: args.libraryID
        });

        let pdfResult = null;
        if (args.autoFetchPdf && createdRes.item && createdRes.item.key) {
          const fetchTool = TOOL_MAP.get("fetch_fulltext_pdf");
          pdfResult = await fetchTool.handler({
            itemKeys: [createdRes.item.key],
            force: false,
            libraryID: args.libraryID
          });
        }

        return Object.assign({}, createdRes, {
          detectedIdentifierType: meta.detectedType,
          pdfFetchResult: pdfResult
        });
      }
    },
    {
      name: "update_item",
      permission: "write",
      description: "修改已有文献条目的元数据字段、创作者、标签（支持替换或增量增删）或所属分类。",
      inputSchema: {
        type: "object",
        properties: {
          itemKey: { type: "string", description: "要修改的条目 key 或 itemID" },
          fields: { type: "object", description: "要更新的字段键值对" },
          creators: { type: "array", items: { type: ["object", "string"] }, description: "若提供，将替换该条目的创作者列表" },
          addTags: { type: "array", items: { type: "string" } },
          removeTags: { type: "array", items: { type: "string" } },
          replaceTags: { type: "array", items: { type: "string" } },
          addToCollections: { type: "array", items: { type: "string" } },
          removeFromCollections: { type: "array", items: { type: "string" } },
          remark: { type: "string", description: "可选：写入 Zotero Style 右侧“简记”（无损更新 extra 字段中的 remark: 行，如 \"[1]\"）" },
          libraryID: { type: "number" }
        },
        required: ["itemKey"]
      },
      handler: async (args) => {
        const item = await resolveItem(args.itemKey, args.libraryID);
        const skippedFields = [];

        if (args.fields && typeof args.fields === "object") {
          for (const [k, v] of Object.entries(args.fields)) {
            try {
              item.setField(k, v === null || v === undefined ? "" : String(v));
            } catch (_e) {
              skippedFields.push(k);
            }
          }
        }
        if (args.remark !== undefined) {
          const curExtra = safeField(item, "extra");
          item.setField("extra", setRemarkInExtra(curExtra, args.remark));
        }
        if (Array.isArray(args.creators)) {
          item.setCreators(normalizeCreatorsInput(args.creators));
        }
        if (Array.isArray(args.replaceTags)) {
          item.setTags(args.replaceTags.map((t) => ({ tag: String(t) })));
        } else {
          for (const t of args.addTags || []) item.addTag(String(t));
          for (const t of args.removeTags || []) item.removeTag(String(t));
        }
        for (const ck of args.addToCollections || []) {
          const c = await resolveCollection(ck, item.libraryID);
          item.addToCollection(c.id);
        }
        for (const ck of args.removeFromCollections || []) {
          const c = await resolveCollection(ck, item.libraryID);
          item.removeFromCollection(c.id);
        }

        await item.saveTx();
        return { updated: true, skippedFields, item: await serializeItemFull(item) };
      }
    },
    {
      name: "delete_items",
      permission: "delete",
      description: "删除文献条目（默认移入 Zotero 回收站，只有显式传 permanent: true 才会永久抹除）。",
      inputSchema: {
        type: "object",
        properties: {
          itemKeys: { type: "array", items: { type: "string" } },
          permanent: { type: "boolean", description: "默认 false（移入回收站）" },
          libraryID: { type: "number" }
        },
        required: ["itemKeys"]
      },
      handler: async (args) => {
        const results = [];
        for (const k of args.itemKeys || []) {
          const item = await resolveItem(k, args.libraryID);
          if (args.permanent) {
            await item.eraseTx();
          } else {
            item.deleted = true;
            await item.saveTx();
          }
          results.push({ key: item.key, permanent: Boolean(args.permanent) });
        }
        return { deletedCount: results.length, results };
      }
    },
    {
      name: "manage_item_collections",
      permission: "write",
      description: "批量将多篇文献加入或移出指定分类。",
      inputSchema: {
        type: "object",
        properties: {
          itemKeys: { type: "array", items: { type: "string" } },
          collectionKey: { type: "string" },
          action: { type: "string", enum: ["add", "remove"] },
          libraryID: { type: "number" }
        },
        required: ["itemKeys", "collectionKey", "action"]
      },
      handler: async (args) => {
        const col = await resolveCollection(args.collectionKey, args.libraryID);
        let updated = 0;
        for (const k of args.itemKeys || []) {
          const item = await resolveItem(k, col.libraryID);
          if (args.action === "add") item.addToCollection(col.id);
          else item.removeFromCollection(col.id);
          await item.saveTx();
          updated++;
        }
        return { collectionKey: col.key, collectionName: col.name, action: args.action, updatedCount: updated };
      }
    },
    {
      name: "manage_item_tags",
      permission: "write",
      description: "批量为多篇文献添加或删除标签。",
      inputSchema: {
        type: "object",
        properties: {
          itemKeys: { type: "array", items: { type: "string" } },
          tags: { type: "array", items: { type: "string" } },
          action: { type: "string", enum: ["add", "remove"] },
          libraryID: { type: "number" }
        },
        required: ["itemKeys", "tags", "action"]
      },
      handler: async (args) => {
        let updated = 0;
        for (const k of args.itemKeys || []) {
          const item = await resolveItem(k, args.libraryID);
          for (const t of args.tags || []) {
            if (args.action === "add") item.addTag(String(t));
            else item.removeTag(String(t));
          }
          await item.saveTx();
          updated++;
        }
        return { action: args.action, tags: args.tags, updatedCount: updated };
      }
    },

    // --- 5. PDF & Attachments ---
    {
      name: "attach_pdf_from_file",
      permission: "write",
      description: "从本地磁盘绝对路径导入或链接 PDF（或其它文件）到指定文献条目（若不传 parentItemKey 则作为独立附件导入，支持通过 collectionKeys 直接放入左侧指定文件夹与文献并列）。",
      inputSchema: {
        type: "object",
        properties: {
          filePath: { type: "string", description: "本地文件绝对路径，例如 D:/Papers/example.pdf" },
          parentItemKey: { type: "string", description: "可选：要挂接的父文献条目 key 或 itemID" },
          collectionKeys: { type: "array", items: { type: "string" }, description: "可选：当作为独立附件导入时，直接放入指定的左侧文件夹 key 列表" },
          tags: { type: "array", items: { type: "string" } },
          title: { type: "string", description: "可选：附件显示标题" },
          linkOnly: { type: "boolean", description: "false=复制到 Zotero 存储目录（默认），true=仅创建本地文件链接" },
          libraryID: { type: "number" }
        },
        required: ["filePath"]
      },
      handler: async (args) => {
        const exists = await IOUtils.exists(args.filePath);
        if (!exists) throw new Error(`本地文件不存在：${args.filePath}`);

        let parentItemID;
        let libID = getDefaultLibraryID(args.libraryID);
        if (args.parentItemKey) {
          const parent = await resolveItem(args.parentItemKey, libID);
          parentItemID = parent.id;
          libID = parent.libraryID;
        }

        const opts = {
          file: args.filePath,
          libraryID: libID,
          parentItemID,
          title: args.title || PathUtils.filename(args.filePath)
        };
        const att = args.linkOnly
          ? await Zotero.Attachments.linkFromFile(opts)
          : await Zotero.Attachments.importFromFile(opts);

        let needsSave = false;
        if (!parentItemID && Array.isArray(args.collectionKeys) && args.collectionKeys.length > 0) {
          const colIDs = [];
          for (const ck of args.collectionKeys) {
            const c = await resolveCollection(ck, libID);
            colIDs.push(c.id);
          }
          att.setCollections(colIDs);
          needsSave = true;
        }
        if (Array.isArray(args.tags) && args.tags.length > 0) {
          att.setTags(args.tags.map((t) => ({ tag: String(t) })));
          needsSave = true;
        }
        if (needsSave) {
          await att.saveTx();
        }
        return { attached: true, attachment: await serializeAttachment(att) };
      }
    },
    {
      name: "attach_pdf_from_url",
      permission: "write",
      description: "从指定 URL 下载 PDF 文件、校验 %PDF- 文件头后直接挂接到指定文献条目。",
      inputSchema: {
        type: "object",
        properties: {
          url: { type: "string", description: "PDF 下载直链 URL" },
          parentItemKey: { type: "string", description: "目标文献条目 key 或 itemID" },
          filename: { type: "string", description: "可选：保存文件名" },
          validatePdfHeader: { type: "boolean", description: "默认 true：校验真实 PDF 魔数头，防止误存 HTML 页面" },
          libraryID: { type: "number" }
        },
        required: ["url", "parentItemKey"]
      },
      handler: async (args) => {
        const parent = await resolveItem(args.parentItemKey, args.libraryID);
        const xhr = await Zotero.HTTP.request("GET", args.url, {
          responseType: "arraybuffer",
          timeout: 30000,
          followRedirects: true,
          successCodes: false,
          headers: {
            Accept: "application/pdf,*/*;q=0.8",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Gecko/20100101 Firefox/128.0"
          }
        });
        if (!xhr || xhr.status < 200 || xhr.status >= 300 || !xhr.response) {
          throw new Error(`下载失败：HTTP ${xhr ? xhr.status : 0}`);
        }
        const bytes = new Uint8Array(xhr.response);
        if (args.validatePdfHeader !== false && !isValidPdfBytes(bytes)) {
          throw new Error("目标 URL 返回的内容不是有效的 PDF 文件（可能被重定向到登录页或 HTML 页面）");
        }
        const fname = (args.filename || `${parent.key}.pdf`).replace(/[\\/:*?"<>|]+/g, "_");
        const tempPath = PathUtils.join(Zotero.getTempDirectory().path, `aibridge_${Date.now()}_${fname}`);
        await IOUtils.write(tempPath, bytes);
        try {
          const att = await Zotero.Attachments.importFromFile({
            file: tempPath,
            parentItemID: parent.id,
            title: fname,
            contentType: "application/pdf"
          });
          return { attached: true, sizeBytes: bytes.byteLength, attachment: await serializeAttachment(att) };
        } finally {
          await IOUtils.remove(tempPath, { ignoreAbsent: true });
        }
      }
    },
    {
      name: "fetch_fulltext_pdf",
      permission: "write",
      description: "自动通过多渠道获取指定文献（单篇或批量）的全文 PDF 并挂接。已安装 PDF Harvester 插件时直接调用其全渠道引擎，否则回退内置开放获取抓取。",
      inputSchema: {
        type: "object",
        properties: {
          itemKeys: { type: "array", items: { type: "string" }, description: "要获取全文 PDF 的文献 key 列表" },
          force: { type: "boolean", description: "若条目已有 PDF 是否仍强制重新获取（默认 false）" },
          sources: { type: "array", items: { type: "string" }, description: "可选：仅使用指定渠道 ID 列表" },
          showProgress: { type: "boolean", description: "是否在 Zotero 界面显示进度弹窗（默认 true）" },
          libraryID: { type: "number" }
        },
        required: ["itemKeys"]
      },
      handler: async (args) => {
        const items = [];
        for (const k of args.itemKeys || []) {
          items.push(await resolveItem(k, args.libraryID));
        }
        if (items.length === 0) throw new Error("itemKeys 不能为空");

        // Preferred: delegate to Plugin 1 (Zotero PDF Harvester)
        if (Zotero.PDFHarvester && typeof Zotero.PDFHarvester.fetchForItems === "function") {
          const summary = await Zotero.PDFHarvester.fetchForItems(items, {
            force: Boolean(args.force),
            sources: args.sources,
            showProgress: args.showProgress !== false
          });
          return Object.assign({ engine: "zotero-pdf-harvester", engineVersion: Zotero.PDFHarvester.version }, summary);
        }

        // Built-in fallback if Plugin 1 is not installed
        const results = [];
        const attachUrlTool = TOOL_MAP.get("attach_pdf_from_url");
        for (const item of items) {
          const doi = safeField(item, "DOI");
          if (!doi) {
            results.push({ status: "not_found", itemKey: item.key, reason: "未安装 PDF Harvester 插件且条目无 DOI" });
            continue;
          }
          try {
            const up = await fetchJsonSimple(
              `https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?email=zotero-ai-bridge@example.org`
            );
            const pdfUrl = up && up.best_oa_location && up.best_oa_location.url_for_pdf;
            if (!pdfUrl) {
              results.push({ status: "not_found", itemKey: item.key, reason: "Unpaywall 无 OA PDF（建议安装 PDF Harvester 插件启用全渠道）" });
              continue;
            }
            const attached = await attachUrlTool.handler({
              url: pdfUrl,
              parentItemKey: item.key,
              libraryID: item.libraryID
            });
            results.push({ status: "success", itemKey: item.key, source: "unpaywall_fallback", pdfUrl, attachment: attached.attachment });
          } catch (e) {
            results.push({ status: "failed", itemKey: item.key, reason: String(e) });
          }
        }
        return {
          engine: "builtin_fallback",
          total: results.length,
          success: results.filter((r) => r.status === "success").length,
          results
        };
      }
    },
    {
      name: "get_attachment_info",
      permission: "read",
      description: "获取附件的详细信息、本地真实文件路径、是否存在及 MIME 类型。",
      inputSchema: {
        type: "object",
        properties: {
          attachmentKey: { type: "string" },
          libraryID: { type: "number" }
        },
        required: ["attachmentKey"]
      },
      handler: async (args) => {
        const att = await resolveItem(args.attachmentKey, args.libraryID);
        if (!att.isAttachment()) throw new Error("该条目不是附件类型");
        return await serializeAttachment(att);
      }
    },

    // --- 6. Notes & Annotations ---
    {
      name: "create_note",
      permission: "write",
      description: "创建文献子笔记或独立笔记（支持 Markdown 自动转富文本 HTML，支持通过 collectionKeys 将独立笔记直接放入指定左侧文件夹与文献并列）。",
      inputSchema: {
        type: "object",
        properties: {
          content: { type: "string", description: "笔记正文（支持 Markdown 或 HTML）" },
          parentItemKey: { type: "string", description: "可选：父文献条目 key（留空则创建独立笔记，可放入 collectionKeys）" },
          collectionKeys: { type: "array", items: { type: "string" }, description: "可选：独立笔记要放入的左侧分类/文件夹 key 列表" },
          tags: { type: "array", items: { type: "string" } },
          libraryID: { type: "number" }
        },
        required: ["content"]
      },
      handler: async (args) => {
        const note = new Zotero.Item("note");
        let libID = getDefaultLibraryID(args.libraryID);
        if (args.parentItemKey) {
          const parent = await resolveItem(args.parentItemKey, libID);
          note.parentID = parent.id;
          libID = parent.libraryID;
        }
        note.libraryID = libID;
        note.setNote(markdownToSimpleHtml(args.content));
        if (Array.isArray(args.tags) && args.tags.length > 0) {
          note.setTags(args.tags.map((t) => ({ tag: String(t) })));
        }
        if (!args.parentItemKey && Array.isArray(args.collectionKeys) && args.collectionKeys.length > 0) {
          const colIDs = [];
          for (const ck of args.collectionKeys) {
            const c = await resolveCollection(ck, libID);
            colIDs.push(c.id);
          }
          note.setCollections(colIDs);
        }
        await note.saveTx();
        return {
          created: true,
          noteID: note.id,
          key: note.key,
          parentID: note.parentID || null,
          collectionKeys: args.collectionKeys || []
        };
      }
    },
    {
      name: "set_item_remark",
      permission: "write",
      description: "设置文献右侧“简记”（Zotero Style / Ethereal Style 插件读取 extra 字段中的 remark: 行），无损保留 extra 中的 PMID/arXiv 等其它元数据，支持批量设置正文标号（如 [1]、[2]）。",
      inputSchema: {
        type: "object",
        properties: {
          items: {
            type: "array",
            description: "要设置简记的条目数组，每项为 { itemKey, remark }",
            items: {
              type: "object",
              required: ["itemKey", "remark"],
              properties: {
                itemKey: { type: "string" },
                remark: { type: "string", description: "简记内容，例如 \"[1]\" 或 \"[1] 核心方法对比\"" }
              }
            }
          },
          libraryID: { type: "number" }
        },
        required: ["items"]
      },
      handler: async (args) => {
        const results = [];
        for (const entry of args.items || []) {
          const item = await resolveItem(entry.itemKey, args.libraryID);
          const nextExtra = setRemarkInExtra(safeField(item, "extra"), entry.remark);
          item.setField("extra", nextExtra);
          await item.saveTx();
          results.push({ itemKey: item.key, remark: entry.remark, updated: true });
        }
        return { updatedCount: results.length, results };
      }
    },
    {
      name: "run_linter_update",
      permission: "write",
      description: "触发已安装的 Zotero Linter（zotero-format-metadata）插件更新并格式化指定文献的元数据；若未检测到 Linter 接口，则自动使用 Crossref/arXiv/PMID 官方接口补全刷新元数据。",
      inputSchema: {
        type: "object",
        properties: {
          itemKeys: { type: "array", items: { type: "string" }, description: "要更新元数据的文献 key 列表" },
          fallbackRefresh: { type: "boolean", description: "未检测到 Linter 时是否自动用 Crossref/arXiv/PMID 补全元数据（默认 true）" },
          libraryID: { type: "number" }
        },
        required: ["itemKeys"]
      },
      handler: async (args) => {
        const items = [];
        for (const k of args.itemKeys || []) {
          items.push(await resolveItem(k, args.libraryID));
        }
        if (items.length === 0) throw new Error("itemKeys 不能为空");

        // 1. Try direct JS API of Zotero Linter (northword/zotero-format-metadata)
        let linterAddon = null;
        const knownNames = ["ZoteroLinter", "FormatMetadata", "Linter", "zoteroLinter", "formatMetadata"];
        for (const key of knownNames) {
          if (Zotero[key]) {
            linterAddon = { name: key, obj: Zotero[key] };
            break;
          }
        }
        if (!linterAddon) {
          for (const key of Object.keys(Zotero)) {
            if (/linter|formatmetadata/i.test(key) && Zotero[key] && typeof Zotero[key] === "object") {
              linterAddon = { name: key, obj: Zotero[key] };
              break;
            }
          }
        }

        if (linterAddon) {
          const obj = linterAddon.obj;
          const candidates = [
            obj.api && obj.api.formatItems,
            obj.api && obj.api.lint,
            obj.formatItems,
            obj.lintItems,
            obj.updateMetadata
          ].filter((fn) => typeof fn === "function");

          if (candidates.length > 0) {
            try {
              await candidates[0].call(obj.api || obj, items);
              return {
                method: "linter_js_api",
                linterGlobal: linterAddon.name,
                updatedCount: items.length,
                itemKeys: items.map((i) => i.key)
              };
            } catch (e) {
              Zotero.debug(`[AIBridge] Linter JS API call failed, trying menu trigger: ${e}`);
            }
          }
        }

        // 2. Try selecting items and invoking Linter context menu item in main window
        const zp = Zotero.getActiveZoteroPane();
        const win = Zotero.getMainWindow();
        if (zp && win && win.document) {
          await zp.selectItems(items.map((i) => i.id));
          const itemMenu = win.document.getElementById("zotero-itemmenu");
          if (itemMenu) {
            const menuItems = Array.from(itemMenu.querySelectorAll("menuitem"));
            const linterMenuItem = menuItems.find((el) => {
              const id = (el.id || "").toLowerCase();
              const label = (el.getAttribute("label") || "").toLowerCase();
              return (
                (id.includes("linter") || id.includes("format-metadata") || label.includes("linter")) &&
                (id.includes("format") ||
                  id.includes("update") ||
                  id.includes("lint") ||
                  label.includes("更新") ||
                  label.includes("格式化") ||
                  label.includes("lint") ||
                  label.includes("format"))
              );
            });
            if (linterMenuItem) {
              linterMenuItem.doCommand();
              return {
                method: "linter_menu_command",
                menuID: linterMenuItem.id,
                menuLabel: linterMenuItem.getAttribute("label") || "",
                triggeredCount: items.length,
                itemKeys: items.map((i) => i.key),
                note: "已选中目标条目并触发 Linter 插件菜单命令（异步执行，请稍候数秒再读取最新元数据）。"
              };
            }
          }
        }

        // 3. Fallback: refresh metadata directly from official Crossref / arXiv / PubMed APIs
        if (args.fallbackRefresh === false) {
          return {
            method: "none",
            updatedCount: 0,
            warning: "未检测到已启用的 Zotero Linter 插件或其菜单命令。"
          };
        }

        const refreshed = [];
        for (const item of items) {
          const doi = safeField(item, "DOI");
          const extra = safeField(item, "extra");
          const pmidMatch = extra.match(/^PMID:\s*(\d+)/im);
          const arxivMatch = extra.match(/^arXiv:\s*([^\s]+)/im) || safeField(item, "url").match(/arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5}(?:v\d+)?)/i);
          const id = doi || (arxivMatch && arxivMatch[1]) || (pmidMatch && pmidMatch[1]);
          if (!id) {
            refreshed.push({ itemKey: item.key, status: "skipped", reason: "无 DOI/arXiv/PMID 可用于刷新" });
            continue;
          }
          try {
            const meta = await lookupIdentifierMetadata(id);
            for (const [k, v] of Object.entries(meta.fields || {})) {
              if (!v || k === "extra") continue;
              try {
                item.setField(k, String(v));
              } catch (_e) {
                // ignore field unsupported by itemType
              }
            }
            if (Array.isArray(meta.creators) && meta.creators.length > 0) {
              item.setCreators(normalizeCreatorsInput(meta.creators));
            }
            await item.saveTx();
            refreshed.push({ itemKey: item.key, status: "refreshed", source: meta.detectedType });
          } catch (err) {
            refreshed.push({ itemKey: item.key, status: "failed", reason: String(err.message || err) });
          }
        }
        return {
          method: "official_api_fallback",
          warning: "未直接匹配到 Zotero Linter 插件命令，已自动使用 Crossref/arXiv/PubMed 官方元数据完成更新。",
          updatedCount: refreshed.filter((r) => r.status === "refreshed").length,
          results: refreshed
        };
      }
    },
    {
      name: "search_item_pdf_evidence",
      permission: "read",
      description: "在指定文献的 PDF 全文中逐页检索引用论点/关键词证据，返回精确页码、邻近章节标题和逐字上下文摘录，用于核查引用内容是否在 PDF 中真实存在。",
      inputSchema: {
        type: "object",
        properties: {
          itemKey: { type: "string", description: "文献条目或 PDF 附件的 key / itemID" },
          queries: {
            type: "array",
            items: { type: "string" },
            description: "要在 PDF 中查找的关键词、短语、数值或核心句列表"
          },
          contextChars: { type: "number", description: "每条命中结果前后保留的字符数（默认 260）" },
          maxMatchesPerQuery: { type: "number", description: "每个检索词最多返回多少处命中（默认 5）" },
          libraryID: { type: "number" }
        },
        required: ["itemKey", "queries"]
      },
      handler: async (args) => {
        const item = await resolveItem(args.itemKey, args.libraryID);
        let targetAtt = null;
        if (item.isAttachment()) {
          targetAtt = item;
        } else if (item.isRegularItem()) {
          for (const attID of item.getAttachments()) {
            const att = await Zotero.Items.getAsync(attID);
            if (att && !isDeleted(att) && att.attachmentContentType === "application/pdf" && (await att.fileExists())) {
              targetAtt = att;
              break;
            }
          }
        }
        if (!targetAtt) {
          return {
            itemKey: item.key,
            hasPdf: false,
            error: "该文献缺少本地 PDF 附件，无法完成 PDF 原文核查"
          };
        }

        const contentObj = await extractAttachmentFullText(targetAtt);
        const rawText = contentObj && contentObj.content ? String(contentObj.content) : "";
        if (!rawText.trim()) {
          return {
            itemKey: item.key,
            attachmentKey: targetAtt.key,
            hasPdf: true,
            indexed: false,
            error: "PDF 文件未能提取出文本（可能是纯图片扫描件，需要 OCR）"
          };
        }

        const hasFormFeed = rawText.includes("\f");
        const pages = hasFormFeed ? rawText.split("\f") : [rawText];
        const totalPages = contentObj && contentObj.totalPages ? Number(contentObj.totalPages) : pages.length;
        const contextChars = Math.min(800, Math.max(80, Number(args.contextChars) || 260));
        const maxPerQuery = Math.min(15, Math.max(1, Number(args.maxMatchesPerQuery) || 5));

        const queryResults = [];
        for (const qRaw of args.queries || []) {
          const query = String(qRaw || "").trim();
          if (!query) continue;
          const matches = [];

          // Build flexible whitespace regex for exact phrase across PDF line breaks
          const flexPattern = query
            .split(/\s+/)
            .filter(Boolean)
            .map(escapeRegExp)
            .join("\\s+");
          const exactRe = flexPattern ? new RegExp(flexPattern, "gi") : null;

          for (let pIdx = 0; pIdx < pages.length && matches.length < maxPerQuery; pIdx++) {
            const pageText = pages[pIdx];
            if (!pageText) continue;
            if (exactRe) {
              exactRe.lastIndex = 0;
              let m;
              while ((m = exactRe.exec(pageText)) !== null && matches.length < maxPerQuery) {
                const start = Math.max(0, m.index - contextChars);
                const end = Math.min(pageText.length, m.index + m[0].length + contextChars);
                const estimatedPage = hasFormFeed
                  ? pIdx + 1
                  : Math.max(1, Math.min(totalPages, Math.ceil(((m.index + 1) / pageText.length) * totalPages)));
                matches.push({
                  matchType: "exact",
                  page: estimatedPage,
                  pageExact: hasFormFeed,
                  sectionHint: detectHeadingNearOffset(pageText, m.index),
                  snippet: pageText.slice(start, end).replace(/\s+/g, " ").trim()
                });
              }
            }
          }

          // Token overlap fallback if exact phrase did not match (handles hyphenation / paraphrased claims)
          if (matches.length === 0) {
            const tokens = query
              .toLowerCase()
              .replace(/[^\p{L}\p{N}]+/gu, " ")
              .split(/\s+/)
              .filter((t) => t.length >= 3);
            if (tokens.length >= 2) {
              const scored = [];
              for (let pIdx = 0; pIdx < pages.length; pIdx++) {
                const pageText = pages[pIdx];
                const chunks = pageText.split(/\r?\n\s*\r?\n/);
                let offset = 0;
                for (const chunk of chunks) {
                  const lower = chunk.toLowerCase();
                  let hitCount = 0;
                  for (const tok of tokens) {
                    if (lower.includes(tok)) hitCount++;
                  }
                  const ratio = hitCount / tokens.length;
                  if (ratio >= 0.5 && chunk.trim().length >= 30) {
                    const estimatedPage = hasFormFeed
                      ? pIdx + 1
                      : Math.max(1, Math.min(totalPages, Math.ceil(((offset + 1) / Math.max(1, pageText.length)) * totalPages)));
                    scored.push({
                      score: ratio,
                      matchType: "fuzzy_paragraph",
                      page: estimatedPage,
                      pageExact: hasFormFeed,
                      sectionHint: detectHeadingNearOffset(pageText, offset),
                      snippet: chunk.replace(/\s+/g, " ").trim().slice(0, contextChars * 2)
                    });
                  }
                  offset += chunk.length + 2;
                }
              }
              scored.sort((a, b) => b.score - a.score);
              for (const s of scored.slice(0, maxPerQuery)) {
                matches.push(s);
              }
            }
          }

          queryResults.push({
            query,
            found: matches.length > 0,
            matchCount: matches.length,
            matches
          });
        }

        return {
          itemKey: item.key,
          title: safeField(item, "title"),
          attachmentKey: targetAtt.key,
          hasPdf: true,
          indexed: true,
          totalPages,
          exactPageSplit: hasFormFeed,
          totalChars: rawText.length,
          queryResults
        };
      }
    },
    {
      name: "update_note",
      permission: "write",
      description: "覆盖或向已有笔记末尾追加内容。",
      inputSchema: {
        type: "object",
        properties: {
          noteKey: { type: "string", description: "笔记条目的 key 或 itemID" },
          content: { type: "string", description: "新内容（Markdown 或 HTML）" },
          append: { type: "boolean", description: "true=追加到原笔记末尾，false=覆盖原内容（默认 false）" },
          libraryID: { type: "number" }
        },
        required: ["noteKey", "content"]
      },
      handler: async (args) => {
        const note = await resolveItem(args.noteKey, args.libraryID);
        if (!note.isNote()) throw new Error("目标条目不是笔记类型");
        const html = markdownToSimpleHtml(args.content);
        if (args.append) {
          note.setNote(`${note.getNote()}\n<hr/>\n${html}`);
        } else {
          note.setNote(html);
        }
        await note.saveTx();
        return { updated: true, noteID: note.id, key: note.key };
      }
    },
    {
      name: "get_annotations",
      permission: "read",
      description: "读取文献 PDF 附件中所有 Zotero 高亮与批注（包含页码、颜色、高亮原文、用户评论、标签）。",
      inputSchema: {
        type: "object",
        properties: {
          itemKey: { type: "string", description: "父文献条目或 PDF 附件的 key / itemID" },
          libraryID: { type: "number" }
        },
        required: ["itemKey"]
      },
      handler: async (args) => {
        const item = await resolveItem(args.itemKey, args.libraryID);
        const attachments = [];
        if (item.isAttachment()) {
          attachments.push(item);
        } else if (item.isRegularItem()) {
          for (const attID of item.getAttachments()) {
            const att = await Zotero.Items.getAsync(attID);
            if (att && !isDeleted(att)) attachments.push(att);
          }
        }

        const annotations = [];
        for (const att of attachments) {
          if (typeof att.getAnnotations !== "function") continue;
          const anns = att.getAnnotations() || [];
          for (const ann of anns) {
            annotations.push({
              key: ann.key,
              attachmentKey: att.key,
              type: ann.annotationType,
              pageLabel: ann.annotationPageLabel || "",
              color: ann.annotationColor || "",
              text: ann.annotationText || "",
              comment: ann.annotationComment || "",
              tags: formatTags(ann),
              dateAdded: ann.dateAdded
            });
          }
        }
        return { itemKey: item.key, count: annotations.length, annotations };
      }
    },

    // --- 7. Export & Maintenance ---
    {
      name: "export_citations",
      permission: "read",
      description: "将指定文献条目导出为 BibTeX、RIS 或 CSL-JSON 格式。",
      inputSchema: {
        type: "object",
        properties: {
          itemKeys: { type: "array", items: { type: "string" } },
          format: { type: "string", enum: ["bibtex", "ris", "csl-json"], description: "导出格式（默认 bibtex）" },
          libraryID: { type: "number" }
        },
        required: ["itemKeys"]
      },
      handler: async (args) => {
        const fmt = args.format || "bibtex";
        const items = [];
        for (const k of args.itemKeys || []) {
          items.push(await resolveItem(k, args.libraryID));
        }
        if (fmt === "csl-json") {
          return { format: fmt, count: items.length, data: items.map(formatCSL) };
        }
        if (fmt === "ris") {
          return { format: fmt, count: items.length, text: items.map(formatRIS).join("\n\n") };
        }
        return { format: "bibtex", count: items.length, text: items.map(formatBibTeX).join("\n\n") };
      }
    },
    {
      name: "find_duplicates",
      permission: "read",
      description: "扫描文库中的疑似重复文献（基于相同 DOI 或标准化标题匹配）。",
      inputSchema: {
        type: "object",
        properties: {
          libraryID: { type: "number" },
          limit: { type: "number", description: "最多返回多少组重复（默认 50）" }
        }
      },
      handler: async (args) => {
        const libID = getDefaultLibraryID(args.libraryID);
        const items = await Zotero.Items.getAll(libID, true, false);
        const byDoi = new Map();
        const byTitle = new Map();

        for (const it of items) {
          if (!it.isRegularItem() || isDeleted(it)) continue;
          const summary = serializeItemSummary(it);
          const doi = summary.DOI.trim().toLowerCase();
          if (doi) {
            if (!byDoi.has(doi)) byDoi.set(doi, []);
            byDoi.get(doi).push(summary);
          }
          const normTitle = summary.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "").trim();
          if (normTitle.length >= 10) {
            if (!byTitle.has(normTitle)) byTitle.set(normTitle, []);
            byTitle.get(normTitle).push(summary);
          }
        }

        const groups = [];
        const seenSets = new Set();
        const pushGroup = (reason, list) => {
          if (list.length < 2) return;
          const sig = list.map((x) => x.key).sort().join("|");
          if (seenSets.has(sig)) return;
          seenSets.add(sig);
          groups.push({ reason, count: list.length, items: list });
        };

        for (const list of byDoi.values()) pushGroup("same_doi", list);
        for (const list of byTitle.values()) pushGroup("same_title", list);

        const max = Math.max(1, Number(args.limit) || 50);
        return { totalDuplicateGroups: groups.length, groups: groups.slice(0, max) };
      }
    }
  ];

  const TOOL_MAP = new Map(TOOLS.map((t) => [t.name, t]));

  function listToolDefinitions() {
    return TOOLS.map((t) => ({
      name: t.name,
      description: `[${t.permission}] ${t.description}`,
      permission: t.permission,
      inputSchema: t.inputSchema
    }));
  }

  async function executeTool(name, args) {
    const tool = TOOL_MAP.get(name);
    if (!tool) {
      throw new Error(`未知工具：${name}`);
    }

    const perm = ns.Auth.checkPermission(tool.permission);
    if (!perm.allowed) {
      ns.Auth.recordAudit({
        tool: name,
        permission: tool.permission,
        ok: false,
        summary: `拒绝执行：${perm.reason}`
      });
      throw new Error(perm.reason);
    }

    const start = Date.now();
    try {
      const result = await tool.handler(args || {});
      ns.Auth.recordAudit({
        tool: name,
        permission: tool.permission,
        ok: true,
        durationMs: Date.now() - start,
        summary: JSON.stringify(args || {}).slice(0, 120)
      });
      return result;
    } catch (err) {
      ns.Auth.recordAudit({
        tool: name,
        permission: tool.permission,
        ok: false,
        durationMs: Date.now() - start,
        summary: String(err).slice(0, 160)
      });
      throw err;
    }
  }

  ns.Ops = {
    TOOLS,
    TOOL_MAP,
    listToolDefinitions,
    executeTool
  };
})(this);
