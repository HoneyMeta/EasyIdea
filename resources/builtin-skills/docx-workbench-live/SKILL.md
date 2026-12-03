---
name: "内置 Skill · DOCX Workbench"
description: "处理一秒写作 Word 编辑器里打开的 DOCX：批注/润色/降重/降AI 走 save_revision 写成真实修订候选并等用户采纳，其它 Word 修改走检查点事务直接写入（实时可见、一步可撤销）并逐项校验。"
license: "AGPL-3.0-only (see LICENSE.txt)"
tools:
  - "writing_docx_get_capabilities"
  - "writing_docx_execute_action"
  - "writing_docx_get_context"
  - "writing_docx_begin_offline_transaction"
  - "writing_docx_offline_get_structure"
  - "writing_docx_offline_execute_action"
  - "writing_docx_commit_offline_transaction"
  - "writing_docx_abort_offline_transaction"
  - "writing_docx_unlock_offline_edit"
  - "writing_docx_get_offline_transaction"
  - "writing_docx_get_live_sessions"
  - "writing_docx_list_targets"
  - "writing_docx_create_target"
  - "writing_docx_get_structure"
  - "writing_docx_select_target"
  - "writing_docx_save_revision"
  - "writing_docx_replace_image"
  - "writing_docx_resolve_insert_position"
  - "writing_docx_insert_image"
  - "writing_docx_import_report"
  - "writing_docx_accept_target"
  - "writing_docx_reject_target"
  - "writing_docx_retry_target"
---

# EasyIdea DOCX Workbench Live Skill

Use this skill only for tasks that modify or review the `.docx` file currently open in the EasyIdea Word editor (one-second writing).
Do not apply these live-session restrictions to unrelated chats, closed DOCX files, or standalone Office DOCX workflows; those use `内置 Skill · DOCX / Word` (builtin-office-docx).

## How AI Writes Reach The Open Document

- The Word editor is EasyIdea's own editor on its own OOXML engine. Every AI write lands in the open document as ONE undo step and is visible immediately. Nothing is reloaded or re-opened.
- There are exactly two write routes:
  1. Fixed review candidates — polish, plagiarism reduction, AI-rate reduction, and imported plagiarism / AI-rate report targets — go through `easyidea-domain_writing_docx_save_revision`. The candidate is written as real tracked changes authored "EasyIdea AI" plus an anchored `候选预览` comment. The target stays `revisionState:"pending"` until the user accepts or rejects it.
  2. Every other change (ordinary text edits, formatting, new paragraphs, headers/footers, equations, tables) goes through a checkpoint transaction: begin → `offline_get_structure` → `offline_execute_action` → check the verification flags → commit, or abort to roll back.
- Images use their own tools (`insert_image` / `replace_image`), see Images.

## CRITICAL: 动手前先读 live 当前文档真实状态

- 【不能凭注入的"当前 DOCX 选区/上下文"快照或上一轮记忆判断文档已有内容】用户可能在两轮之间手动删空或改动了文档；注入的快照可能是过期旧内容，你上一轮写过也不代表现在还在。说"草稿已存在/已完整/已写完/无需再写"之前，**必须先调用 `easyidea-domain_writing_docx_get_structure` 或 `easyidea-domain_writing_docx_offline_get_structure({ filePath })` 读取当前真实状态**：`paragraphs` 为空/无可见正文就当空文档去写（`docx.offline.text.appendParagraphs`），绝不能因为"上一轮写过"或"快照里有旧文本"就回复"已经写完了"。

## CRITICAL: 批注 = Live Candidate Comments

- If the user says `批注`, `生成批注`, `仅批注`, `批注预览`, `用批注形式`, `comment`, `annotation`, or asks to polish/rewrite/reduce text "as comments", this is not an ordinary direct edit.
- Required route: generate each `replacementText` in visible OpenCode, then call `easyidea-domain_writing_docx_save_revision`. A candidate exists only when the result has `candidateCreated:true`; it also reports `writeMode:"live"`, `revisionState:"pending"`, and `candidateCount` / `createdCandidateTargetIds`.
- This route is enforced: when the current user request has comment-preview intent, direct-edit offline actions are refused with `blockedByCommentPreviewWorkflow:true`. Treat that block as an instruction to use `easyidea-domain_writing_docx_save_revision`. You do not need a transaction for this route; if you need paragraph locators, read them with the read-only `easyidea-domain_writing_docx_offline_get_structure({ filePath, paragraphOffset, paragraphLimit })`.
- Do not use `docx.offline.text.replaceByLocator`, `docx.offline.text.replaceManyByLocator`, `office_docx_read`, `office_docx_replace_text`, file/terminal DOCX edits, or `Task`/subtask for this route.
- Do not ask the user to select one paragraph first.

## Full-Document Polish (全文 / 每段 / 所有段落 / 整篇)

This is the only procedure for full-document or every-paragraph fixed-review candidates:

1. The workbench pre-creates one `polish` target per body paragraph (status `rewriting`). Page them with `easyidea-domain_writing_docx_list_targets({ filePath, kind:"polish", status:"rewriting", limit:5, offset:0 })`.
2. For each listed target, generate one `replacementText` in OpenCode and call `easyidea-domain_writing_docx_save_revision({ filePath, targetId, kind, replacementText, summary })` once.
3. List again from `offset:0`: saved targets drop out, so the next page is always the remaining work. Stop when the list is empty, or a result reports `allDone:true` / `summary.remaining:0`.
4. Only if `list_targets` returns zero targets: read locators with `easyidea-domain_writing_docx_offline_get_structure({ filePath, paragraphOffset, paragraphLimit })` (read-only, no transaction) and call `easyidea-domain_writing_docx_save_revision({ filePath, kind:"polish", locator, sourceText: locator.text, replacementText, summary })` once per paragraph.

- Write at most 20 candidates per batch/turn, then report the totals from `candidateCount` / `createdCandidateTargetIds` and continue in the next batch if the user wants.
- Never merge several paragraphs into one replacement, and never ask the user to select a paragraph to start.

## save_revision Rules

- Pass `targetId` when one exists (prompt, slash context, `list_targets`, `get_context`). Without a targetId, pass the paragraph `locator` plus the exact `sourceText` (the text you rewrote, from `offline_get_structure` or `get_context`).
- Locators are content-first: `sourceText` is matched exactly, then loosely (whitespace, dashes, full-width brackets); the range is only a hint. If the text matches more than one place the call fails with the candidates; pick the right one by its locator or ask the user. Never guess.
- Citation guard: `replacementText` must keep every citation marker of the source, such as `[12]` or `[3-5]`, at its original position. A result with `code:"docx_save_revision_missing_citations"` lists `missingCitations`; put them back and retry the same target.
- `blockedByOfflineTransaction:true`: a checkpoint transaction is open on this file. Commit it (verified edits) or abort/unlock it, confirm `transactionOpen:false`, then retry the candidate.
- `blockedByStructure:true`: the target is not plain text (equation, table cell, field, TOC, header/footer, ...). Do not retry with a text-only fallback and do not claim completion; use the transaction actions or follow `recommendedAction`.
- `blockedByWorkflow:true`: the call carried `workflowKind:"direct_edit"` or another direct-edit signal. Direct edits belong in a transaction.
- `duplicateSkipped:true` or `candidateCreated:false`: no new candidate was written (the paragraph already has one). Move on; never retry the same paragraph.
- Accept/reject only when the user asks: `easyidea-domain_writing_docx_accept_target` / `easyidea-domain_writing_docx_reject_target`. They resolve only that proposal's own tracked changes; other revisions in the document are untouched.

## OpenCode Only

- OpenCode must perform every rewrite, judgment, summary, and final `replacementText` generation in the visible session.
- The live DOCX tools are deterministic executors only: they read the document and selection, list/create targets, locate ranges, write candidates and direct edits, and accept/reject/retry targets.
- Read structure and deterministic locators first, then edit the resolved object. A user selection or "加入聊天" reference is a hint, not a requirement that the user precisely select the final write range.
- Do not dump Skill text, tool catalogs, slash metadata JSON, or internal DOCX workflow instructions into the user-visible message. These rules belong in this Skill and system context; user messages should carry only the user request plus compact document anchors/snippets.
- MCP, IPC, local tools, and the DOCX editor runtime must not call another AI model or hide nested AI reasoning. Prefer direct tool calls in the current visible OpenCode turn over Task/subtask: the user cannot see delegated details, and a transaction must be closed in the same turn.
- When you need to know what the workbench can do, call `easyidea-domain_writing_docx_get_capabilities` first. Use `easyidea-domain_writing_docx_execute_action` only for deterministic Word operations with explicit arguments.

## Self-Read Before Asking

- Do not require the user to select text just because the task mentions the current DOCX. To modify a formula, table, image, caption, heading, section, or nearby content, first call `easyidea-domain_writing_docx_get_structure` or `easyidea-domain_writing_docx_offline_get_structure` to locate deterministic candidates.
- A right-click "加入聊天" anchor is a strong locator. If it contains `runtimeSelectionId`, `selectionAnchorId`, `targetId`, `contentKind`, `equationContext`, or `tableContext`, use those fields instead of asking the user to select again. `begin_offline_transaction` resolves a passed `runtimeSelectionId` / `targetId` into a locator.
- Ask the user to reselect only after structure lookup and locator resolution both fail or return ambiguity. Show the ambiguous candidates instead of saying "找不到锚点".

## Locators

- `offline_get_structure` returns `paragraphs[]`, each with `locator = { paraId, paragraphIndex, range:{start,end}, text, hash }`. `range` offsets count characters inside that paragraph's text, so they never drift when other paragraphs change.
- Page paragraphs with `paragraphOffset` + `paragraphLimit` (at most 200) and continue while `hasMore` is true. `tables[]` pages with `tableLimit`; `equations[]` lists equations with their locators.
- Pass the same `locator` plus `sourceText` to replace / format / propose actions, and to `save_revision` when there is no targetId. To change part of a paragraph, narrow `range` to that span and set `sourceText` to exactly that substring.
- `hash` identifies the paragraph text you read. If the paragraph changed since then the action fails; read it again instead of reusing old offsets.
- `offline_get_structure` works with a `transactionId`, or with just `filePath` as a read-only read (no transaction, open or closed file).

## Direct Edits: Checkpoint Transaction

For ordinary Word edits that are not fixed review candidates, even plain body text:

1. `easyidea-domain_writing_docx_begin_offline_transaction({ filePath, workflowKind:"direct_edit", runtimeSelectionId?, targetId?, reason })` — takes a checkpoint. The live editor is locked against user typing (overlay with "取消并解除锁定") while your writes appear live.
2. `easyidea-domain_writing_docx_offline_get_structure({ transactionId, paragraphOffset?, paragraphLimit? })`
3. `easyidea-domain_writing_docx_offline_execute_action({ transactionId, action, args })`, then check the verification flags below.
4. `easyidea-domain_writing_docx_commit_offline_transaction({ transactionId })` — saves through the editor's own save, so the user's unsaved edits are kept.

- If no edit is needed, verification fails, or you decide not to modify the document, call `easyidea-domain_writing_docx_abort_offline_transaction({ transactionId })` or `easyidea-domain_writing_docx_unlock_offline_edit({ transactionId, reason })`: the document rolls back to the checkpoint.
- Close every transaction before the final reply. Transactions time out after 30 minutes, and at the end of the turn the app aborts this conversation's uncommitted transactions, so uncommitted writes are lost. Use `easyidea-domain_writing_docx_get_offline_transaction({ transactionId?, filePath? })` to confirm `transactionOpen:false`.
- There is no unpacked copy, no `word/document.xml` to edit, and no sync step. Never edit OOXML by hand and never unzip/rezip the `.docx` with shell or Python. If no action can express the change, say so.
- Never call `easyidea-domain_writing_docx_save_revision` while a transaction is open on the file.

### Actions

- `docx.offline.text.replaceByLocator` — `{ locator, sourceText, replacementText }`. Text only; formatting arguments are refused.
- `docx.offline.text.replaceManyByLocator` — `{ replacements:[{ locator, sourceText, replacementText }] }`, at most 20 items per call; split longer jobs into batches and verify each batch.
- `docx.offline.text.formatByLocator` — `{ locator, sourceText, bold?, italic?, underline?, color?, fontFamily?, fontSize? }` for formatting-only requests.
- `docx.offline.text.appendParagraphs` / `docx.offline.text.insertParagraphs` — new paragraphs, one per line of the new text; with a `locator` they go after that paragraph, without one after the last body paragraph.
- `docx.offline.header.set` / `docx.offline.footer.set` — `{ sectionIndex | sectionIndexes, text, variants?, align? }`. See Header And Footer.
- `docx.offline.equation.replaceByLocator` / `docx.offline.equation.insertAfterLocator` — `latex` (or `mathml` / `omml`). See Equations.
- `docx.offline.table.cell.set` / `docx.offline.table.range.replace`. See Tables.
- `docx.offline.validate` — package validation before commit when the edit was large.

### Verification

- Direct text replace: `replacementVerified:true`, `originalTextRemoved:true`, `exactRangeVerified:true`, `locationVerified:true`, and `candidateCreated:false`, `commentCreated:false`.
- Formatting: `formatVerified:true`, `selectionTextPreserved:true`, `allTargetRunsFormatted:true`.
- Equations: `mathObjectVerified:true`, and `numberPreserved:true` when the equation number had to stay.
- Tables: `cellVerified:true`.
- Headers/footers: `exactSectionTargetVerified:true` and `requestedSectionIndexes` equal to `appliedSectionIndexes`.
- `status` must be `"success"`. `changed:false` is never success, and any verification flag that is false means the edit is not done.
- After a text edit, read the paragraph back: the new text appears once in the intended place, the old text is gone, and there are no duplicated sentence starts, lost citation markers, or old/new text stitched together. If not, abort instead of committing.

## 写入整段/整节/全新内容

- 写入**大段全新内容**（空文档起草、新增一段或多段、文末新增附录/致谢）用离线 direct_edit 事务里的 `docx.offline.text.appendParagraphs`，不要用 `writing_docx_save_revision`（候选是给改写已有段落用的）。
- 空文档 `offline_get_structure` 返回 `paragraphs:[]`，没有段落可 `replaceByLocator`，只能 `appendParagraphs`。内容长就分多次顺序追加。
- **扩写/扩充已有章节 = 原地改，不是文末追加**：先读目标段真实 `locator`，能改写就 `replaceByLocator`；要在某段后插入新段，用 `insertParagraphs` 并把该段的 `locator` 传进去。不要把扩写内容 `appendParagraphs` 到文末冒充"扩充原章节"。
- 章节标题必须自成一段、与正文分行。写整篇 Word 论文时加载 `内置 Skill · Word 论文写作闭环`(builtin-docx-paper-workflow) + `内置 Skill · Word 论文排版（标准单栏）`(builtin-docx-paper-format)，标题层级、公式、表格、引用的写法以它们为准。
- 改 Word 也要应用写作质量技能：生成内容前按任务一并加载 `内置 Skill · 章节写作配方`、`内置 Skill · 学术写作质量与论证`，涉及引用再加 `内置 Skill · 引用质量门禁` 与 `内置 Skill · 文献接地`。每节写到可投稿的充实度，不要每节一两句话。

## Header And Footer

- Write headers/footers inside a transaction with `docx.offline.header.set` / `docx.offline.footer.set`, or with `word.header.set` / `word.footer.set` through `easyidea-domain_writing_docx_execute_action`.
- Target sections with `sectionIndex:4` for one section or `sectionIndexes:[4,7]` for several. Never use `sectionScope:"section:4"`, `sectionScope:"4"`, or similar. `sectionScope:"all"` only when the user wants the whole document.
- Page numbers to sections: the only valid bridge is `easyidea-domain_writing_docx_execute_action({ action:"word.page.resolve", args:{ pageNumbers:[54,55] } })`, which needs the live editor and returns `sectionIndexes`. Offline OOXML cannot infer final pagination by itself, so without the live editor read the section list from `offline_get_structure` and ask the user which section they mean. Never infer a section from headings, TOC entries, `lineIndex`, paragraph order, or search snippets.
- `variants` selects `default` / `first` / `even`; untargeted sections keep what they showed. Drawings, equations and PAGE/NUMPAGES fields in the part are kept and reported in `preserved`.
- Success needs `exactSectionTargetVerified:true` and `appliedSectionIndexes` equal to `requestedSectionIndexes`. A longer old header that merely contains the requested text is not success.

## Equations And Formulas

- Locate equations with `offline_get_structure` (`equations[]`) or the right-click context. Replace with `docx.offline.equation.replaceByLocator({ locator:{ equationNumberText? | tableIndex, rowIndex, equationColumnIndex | paraId }, latex })`; insert with `docx.offline.equation.insertAfterLocator({ locator, latex, equationNumberText? })`.
- If the transaction reports `selectedEquation` / `recommendedLocator`, use that target; pick another equation only when the user named it.
- Do not paste formula prose, Unicode math, or LaTeX as plain body text when the user asks for a Word equation, and never put equations into `writing_docx_save_revision`.
- Success requires `mathObjectVerified:true` and, when the number must stay, `numberPreserved:true`.

## Tables

- Read `tables[]` (and cell coordinates) from `offline_get_structure` or `writing_docx_get_context({ selection:true })`.
- Use `docx.offline.table.cell.set({ tableIndex, rowIndex, columnIndex, text })` or `docx.offline.table.range.replace({ tableIndex, startRow, startColumn, values:[[...]] })` with explicit coordinates.
- Do not use `writing_docx_save_revision` to edit table cells. Never write into the first cell or the current cursor as a fallback. Success requires `cellVerified:true`.

## Images

- To insert a newly generated image, generate it in the visible OpenCode turn and call `easyidea-domain_writing_docx_insert_image({ filePath, imagePath or dataUrl, targetId })` when a targetId or `rsel-*` runtimeSelectionId is present.
- Without a safe anchor, call `easyidea-domain_writing_docx_get_structure`, then `easyidea-domain_writing_docx_resolve_insert_position` with figureLabel/title/caption/nearText/section/query, then `insert_image` with the returned targetId. `insert_image` also accepts those resolver fields directly.
- `targetId` and `runtimeSelectionId` are different fields: never copy a targetId into `runtimeSelectionId` / `selectionAnchorId`. Do not retry at the current cursor. Do not call `save_revision` just to add a caption.
- To redraw/replace an image added from the DOCX context menu, call `easyidea-domain_writing_docx_replace_image({ filePath, imagePath or dataUrl, imageSelectionAnchorId })` after generating/editing it.

## Hard Rules

- For a task that modifies the currently open DOCX, use only EasyIdea Domain DOCX tools. OpenCode-visible names are `easyidea-domain_writing_docx_*`; raw names such as `writing_docx_get_context` are only registry tool IDs.
- If a direct `easyidea-domain_writing_docx_*` tool is not in the current schema, do not ask the user and do not read the DOCX file. Use `easyidea-domain_mcp_list_tools({ groupIds:["writing"] })` if needed, then `easyidea-domain_mcp_call_tool({ toolId:"domain:easyidea-domain:writing_docx_get_context", arguments:{...} })` or the matching `domain:easyidea-domain:writing_docx_*` toolId.
- If you are unsure whether a DOCX path is open, call `easyidea-domain_writing_docx_get_live_sessions({ filePath })`. `isOpen:true` means this skill applies; `isOpen:false` means the regular DOCX / Word Skill applies. If the host prompt says the task came from the Word workbench, do not ask whether the file is open.
- Never call invented names such as WritingDocxGetContext, EasyIdeaDomainWritingDocxGetContext, or bare writing_docx_get_context as OpenCode tools.
- Never read the active `.docx` binary through generic file, Office, terminal, or source-code tools. The prompt and `easyidea-domain_writing_docx_get_context` / `get_structure` provide the text.
- Never call office_docx_replace_text, office_docx_read, file_replace, file_create, file_append, terminal unzip/zip, PowerShell file writes, or any direct source-file edit against the open DOCX; these are refused on a file open in the editor.
- Never call `easyidea-domain_writing_docx_execute_action` with `docx.text.rewritePreview`, `word.findReplace`, `word.revision.accept`, `word.revision.acceptAll`, `word.revision.reject`, or `word.revision.rejectAll`. They are blocked: fixed review rewrites use `save_revision`, ordinary edits use the transaction, and accept/reject use the target tools.
- Never create a separate DOCX and claim the current editor changed.
- If a targetId already exists, do not create another target or call `select_target`; read that target and save against the same targetId.
- If a live tool returns `live_docx_session_not_found` for a task that must act on the open editor, tell the user to open the DOCX in one-second writing first.

## Workflow

- Selection task: call `easyidea-domain_writing_docx_create_target({ filePath, kind })` if the user invoked an action on the current selection, then `easyidea-domain_writing_docx_get_context({ filePath, targetId })`.
- Report task: call `easyidea-domain_writing_docx_import_report({ filePath, reportPath, kind })`, then page targets with `easyidea-domain_writing_docx_list_targets({ filePath, kind, status:"pending", limit:5, offset:0 })`.
- Batch task: repeatedly call `easyidea-domain_writing_docx_list_targets({ filePath, kind, status:"rewriting", limit:5, offset:0 })`; after each saved rewrite list again from offset 0.
- For each fixed-review target: read context, check `contentKind`, generate one `replacementText` in OpenCode, call `easyidea-domain_writing_docx_save_revision({ filePath, targetId, kind, replacementText, summary })`. Success is a pending candidate, not final acceptance; tell the user exactly how many candidates were created.
- Direct-edit task: read structure, begin a transaction, run the action, check the flags, commit. Tell the user the document was changed directly (one undo step), not that a candidate is waiting.
- Accept/reject/retry: call `easyidea-domain_writing_docx_accept_target` / `easyidea-domain_writing_docx_reject_target` / `easyidea-domain_writing_docx_retry_target`. `easyidea-domain_writing_docx_select_target` is only for explicit user navigation.

## Quality Bar

- Preserve facts, citations, formulas, data, terminology, numbering, and the user's intent.
- Do not merge multiple targets into one rewrite.
- Do not output only rewritten text in chat when the user asked to apply changes.
- Keep summaries brief and suitable for a Word comment or review card.

## Tools

- easyidea-domain_writing_docx_get_live_sessions (raw registry ID: domain:easyidea-domain:writing_docx_get_live_sessions)
- easyidea-domain_writing_docx_get_capabilities (raw registry ID: domain:easyidea-domain:writing_docx_get_capabilities)
- easyidea-domain_writing_docx_get_context (raw registry ID: domain:easyidea-domain:writing_docx_get_context)
- easyidea-domain_writing_docx_get_structure (raw registry ID: domain:easyidea-domain:writing_docx_get_structure)
- easyidea-domain_writing_docx_list_targets (raw registry ID: domain:easyidea-domain:writing_docx_list_targets)
- easyidea-domain_writing_docx_create_target (raw registry ID: domain:easyidea-domain:writing_docx_create_target)
- easyidea-domain_writing_docx_select_target (raw registry ID: domain:easyidea-domain:writing_docx_select_target)
- easyidea-domain_writing_docx_save_revision (raw registry ID: domain:easyidea-domain:writing_docx_save_revision)
- easyidea-domain_writing_docx_accept_target (raw registry ID: domain:easyidea-domain:writing_docx_accept_target)
- easyidea-domain_writing_docx_reject_target (raw registry ID: domain:easyidea-domain:writing_docx_reject_target)
- easyidea-domain_writing_docx_retry_target (raw registry ID: domain:easyidea-domain:writing_docx_retry_target)
- easyidea-domain_writing_docx_import_report (raw registry ID: domain:easyidea-domain:writing_docx_import_report)
- easyidea-domain_writing_docx_execute_action (raw registry ID: domain:easyidea-domain:writing_docx_execute_action)
- easyidea-domain_writing_docx_begin_offline_transaction (raw registry ID: domain:easyidea-domain:writing_docx_begin_offline_transaction)
- easyidea-domain_writing_docx_offline_get_structure (raw registry ID: domain:easyidea-domain:writing_docx_offline_get_structure)
- easyidea-domain_writing_docx_offline_execute_action (raw registry ID: domain:easyidea-domain:writing_docx_offline_execute_action)
- easyidea-domain_writing_docx_commit_offline_transaction (raw registry ID: domain:easyidea-domain:writing_docx_commit_offline_transaction)
- easyidea-domain_writing_docx_abort_offline_transaction (raw registry ID: domain:easyidea-domain:writing_docx_abort_offline_transaction)
- easyidea-domain_writing_docx_unlock_offline_edit (raw registry ID: domain:easyidea-domain:writing_docx_unlock_offline_edit)
- easyidea-domain_writing_docx_get_offline_transaction (raw registry ID: domain:easyidea-domain:writing_docx_get_offline_transaction)
- easyidea-domain_writing_docx_replace_image (raw registry ID: domain:easyidea-domain:writing_docx_replace_image)
- easyidea-domain_writing_docx_resolve_insert_position (raw registry ID: domain:easyidea-domain:writing_docx_resolve_insert_position)
- easyidea-domain_writing_docx_insert_image (raw registry ID: domain:easyidea-domain:writing_docx_insert_image)
