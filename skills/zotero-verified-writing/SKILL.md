---
name: zotero-verified-writing
description: >-
  Use this skill whenever the user asks the AI to write an academic article,
  literature review, research section, technical report, or paper draft with
  references and Zotero management. Enforces a 4-step verified citation workflow:
  (1) write with numbered Zotero-style citations and a complete reference list,
  (2) organize all cited references into a dedicated Zotero collection with
  matching citation numbers written to each item's Remark (简记 / extra remark:),
  (3) update all metadata via Zotero Linter and download full-text PDFs via
  Zotero PDF Harvester, and (4) verify every cited claim sentence-by-sentence
  against the actual PDF text with exact quotes and page/section locations,
  export both the final article and the verification report as formatted PDF
  files, and save the verification report PDF inside the same Zotero collection
  alongside the references.
---

# Zotero 学术写作与参考文献全流程核查规范

本 Skill 确保 AI 撰写的每一篇带参考文献的文章都满足**“文献 100% 真实存在、元数据规范、PDF 全文齐全、每处引用均经 PDF 原文逐字核验且引用恰当”**的科研级标准，并通过 **Zotero AI Bridge** 与 **Zotero PDF Harvester** 自动完成 Zotero 文献归档与核查报告入库。

---

## 核心铁律（不可违背）

1. **零编造原则**：绝不允许凭记忆捏造论文标题、作者、年份、期刊、DOI 或页码。每篇拟引用的文献必须先通过 Zotero 现有文库（`search_items`）或权威学术检索确认其真实 DOI / arXiv ID / PMID / ISBN 后方可写入正文。
2. **零虚构证据原则**：核查报告中的每一条“PDF 原文摘录”与“页码/章节位置”必须直接来自 `search_item_pdf_evidence` 或 `get_item_fulltext` 返回的真实文本；若某篇文献未能获取 PDF 或扫描件无文本层，必须如实标注为 `⏳ 缺 PDF / 待人工核验`，绝不可伪造摘录或页码。
3. **先核查、发现问题必回改**：第四步若发现某处引用与 PDF 原文不符、夸大结论或张冠李戴，必须先修正文章正文或更换真实匹配的参考文献，并同步更新 Zotero 文件夹、简记标号与核查报告，直至所有已获取 PDF 的引用均通过核验。

---

## 前置检查

开始执行前，先调用 `get_zotero_status` 确认：
- Zotero AI Bridge 已连接且 `allowWrite === true`。
- `pdfHarvesterInstalled === true`（确认 Zotero PDF Harvester 已安装并就绪）。
- 若未连接 Zotero，先提示用户打开 Zotero 并启用插件后再继续执行 Zotero 同步步骤。

---

## 四步标准执行流程

### 第一步：撰写文章并插入 Zotero 格式数字标号与文末参考文献

1. **收集与锁定真实文献**：
   - 先调用 `search_items` 检索用户 Zotero 文库中已有的相关文献；需要补充新文献时，先确认真实的 DOI / arXiv ID / PMID / ISBN。
2. **正文数字标号规范**（详见 [zotero-citation-formats.md](./references/zotero-citation-formats.md)）：
   - 按参考文献在正文中**首次出现的先后顺序**连续编号：`[1]`、`[2]`、`[3]`……
   - 同一处引用多篇使用标准合并写法：如 `[1, 3]`、`[2–5]`。
   - 若用户需要 Markdown/Obsidian 联动跳转，可采用 Zotero 链接格式 `[1](zotero://select/library/items/<ITEM_KEY>)`；若是纯文本/Word 学术稿件，使用标准上标/方括号数字标号 `[1]`（并在 Zotero 建库完成后保持编号完全一致）。
   - 记录一份内部映射表：`编号 -> { itemKey, DOI/ID, 正文中所有引用该文献的原句列表, 该处主张的核心论点 }`，供第二至第四步精确使用。
3. **文末参考文献列表**：
   - 在文章末尾新增 `## 参考文献`（英文文章用 `## References`）章节。
   - 严格按 `[1]` 至 `[N]` 顺序逐条列出完整、规范的参考文献条目（默认采用 GB/T 7714-2015 顺序编码制，若用户指定 IEEE / Nature / Vancouver 等数字制则按要求输出，均包含作者、篇名、期刊/会议、年份、卷期页码及 DOI）。

---

### 第二步：在 Zotero 左侧建立独立文件夹并在右侧“简记”标注正文标号

1. **创建独立文件夹（Collection）**：
   - 调用 `create_collection` 在当前文库创建专属文件夹，命名格式：`《<文章简题>》参考文献 (YYYY-MM-DD)`（如用户指定了父文件夹，传入 `parentCollectionKey`）。
   - 记录返回的 `collectionKey`。
2. **将全部参考文献入库并归入该文件夹**：
   - 若文献已在 Zotero 中存在：调用 `manage_item_collections`（`action: "add"`）将其加入 `collectionKey`。
   - 若文献尚未入库：调用 `create_item_by_identifier`（传入真实 `identifier`，并设置 `collectionKeys: [collectionKey]`、`skipIfDoiExists: true`）自动拉取真实题录并放入该文件夹。
   - 对每一篇都核对已成功归入 `collectionKey`，确保无遗漏、无多余条目。
3. **在右侧“简记”标注正文数字标号**：
   - Zotero 中文常用插件 **Zotero Style（Ethereal Style）** 的右侧“简记”列/面板读取的是条目 `extra` 字段中的 `remark:` 行。
   - 按正文编号 `[1]` ~ `[N]` 批量调用 `set_item_remark`：
     - 简记格式统一为：`[1]`、`[2]`……（或带极简锚点如 `[1] 引言-研究背景`，编号 `[n]` 必须位于最前面以便一眼排序核对）。
   - **校验点**：确认文件夹内共 `N` 篇文献，且每篇的 `remark` 标号与正文 `[1]`~`[N]` 一一对应、无重复无跳号。

---

### 第三步：调用 Linter 更新元数据并用 PDF Harvester 下载全文 PDF

1. **使用 Linter 更新所有参考文献元数据**：
   - 收集第二步文件夹内全部 `N` 篇文献的 `itemKeys` 列表。
   - 调用 `run_linter_update`（传入 `itemKeys`）触发已安装的 **Zotero Linter** 插件批量更新与格式化元数据。
   - 若返回 `method: "linter_menu_command"`（异步触发），等待约 5–10 秒后调用 `get_item` 检查关键条目元数据已更新完成。
   - **一致性同步**：若 Linter 更新补全了卷、期、页码、标准期刊名或作者拼写，立即同步修订第一步文章末尾的参考文献条目，保证文末列表与 Zotero 最新元数据完全一致。
2. **使用 Zotero PDF Harvester 下载所有参考文献 PDF 全文**：
   - 调用 `fetch_fulltext_pdf`（传入全部 `itemKeys`，`force: false`，`showProgress: true`），插件将自动联动 **Zotero PDF Harvester** 通过多渠道（开放获取渠道 + 用户配置的机构代理/自定义解析源）下载并校验 `%PDF-` 真实 PDF 全文。
   - 汇总下载结果：
     - 记录每篇的获取状态（已有 PDF / 成功命中某渠道 / 未找到）。
     - 若存在未能自动下载 PDF 的条目，向用户清晰列出清单（含标号、标题、DOI）；若用户提供本地 PDF 路径，调用 `attach_pdf_from_file` 立即补挂。

---

### 第四步：逐篇 PDF 原文真实性核查并生成并列核查报告

对 `[1]` 到 `[N]` 的**每一篇**参考文献，必须逐一核查其在正文中的**每一处**引用：

1. **逐篇取证**：
   - 对每处引用提取 2–4 个关键检索词/短语/核心数值（英文论文同时使用英文专业术语检索，中文论文用中文关键词）。
   - 调用 `search_item_pdf_evidence`（传入 `itemKey` 与 `queries`）在 PDF 全文中定位精确页码、邻近章节标题和逐字原文摘录。
   - 若关键词命中模糊或需确认上下文逻辑（如实验条件、样本量、局限性），继续调用 `get_item_fulltext`（配合 `offset`、`maxChars`）精读对应页面全文。
2. **严格判定引用真实性与恰当性**：
   - **✅ 核查通过**：PDF 原文存在明确依据，且正文的转述、数据与逻辑推理忠实准确。
   - **⚠️ 需修订（偏差/过度推断）**：PDF 存在相关内容，但正文表述存在数值误差、范围扩大、因果夸大或细节不准 → **必须当场修改正文对应句子**，并在报告中记录修订结果。
   - **❌ 未通过（原文无此内容 / 错引）**：PDF 全文不支持该论点 → **必须撤换该处引用或删除该无依据表述**，重新编号并同步更新 Zotero 文件夹与简记！
   - **⏳ 缺 PDF 无法核验**：未能下载到有效 PDF 或扫描件未 OCR → 如实标注原因，提示用户补传 PDF 后二次复核，严禁编造页码或摘录。
3. **生成 PDF 格式核查报告并放入同一 Zotero 文件夹（与文献并列）**：
   - 严格参考 [verification-report-template.md](./resources/verification-report-template.md) 撰写结构化核查报告（Markdown），必须包含：
     - 核查总览表（总引用篇数、PDF 获取数、通过/修订/待补数、逐篇状态速览）；
     - 逐篇核查明细（`[1]` ~ `[N]`）：文献信息、正文引用原句、**PDF 原文逐字摘录**、**PDF 精确位置（第 X 页 / 章节或图表位置）**、引用合理性与恰当性结论。
   - 调用 [render-pdf.ps1](./scripts/render-pdf.ps1) 将核查报告渲染导出为排版精美的 **PDF 文件**（如 `《文章简题》参考文献核查报告.pdf`）：
     `powershell -NoProfile -ExecutionPolicy Bypass -File ./scripts/render-pdf.ps1 -InputPath <report.md> -OutputPath <report.pdf> -Title "参考文献真实性与 PDF 原文核查报告"`
   - 调用 `attach_pdf_from_file`（**不传 `parentItemKey`，传入 `collectionKeys: [第二步创建的 collectionKey]`**）将这份**核查报告 PDF** 直接放入第二步创建的 Zotero 左侧文件夹内，与所有参考文献条目并列显示！（如插件版本尚未支持独立附件 `collectionKeys`，可先导入并调用 `manage_item_collections` 加入该文件夹，或同步保留一份同级独立笔记。）
4. **最终文章输出为 PDF 与界面聚焦**：
   - 将同步了 Linter 最新元数据与第四步修订内容的**最终定稿文章**，同样调用 [render-pdf.ps1](./scripts/render-pdf.ps1) 渲染输出为排版精美的 **PDF 文件**（保存至用户指定路径或当前工作区输出目录，如 `output/《文章标题》.pdf`），作为最终交付文件呈现给用户。
   - 调用 `select_collection` 将 Zotero 主窗口切换到该文件夹，让用户直接看到全部参考文献（带右侧简记标号与 PDF 附件）及并列的**核查报告 PDF**。
   - 向用户交付最终文章 **PDF 文件链接**、核查报告 **PDF 文件链接**以及简洁的核查汇总。
