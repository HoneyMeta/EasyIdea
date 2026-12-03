---
name: "内置 Skill · PPTX / Slides"
description: "读取、创建、修改和导出 PPTX：报告模块走 HTML-first 可编辑导出链路；独立 deck 用 pptxgenjs（bun）生成，模板用 python-pptx / XML 修改，并做结构校验、版面检查与缩略图复查。"
license: "AGPL-3.0-only (see LICENSE.txt)"
tools:
  - "office_pptx_read"
  - "office_pptx_create"
  - "office_pptx_export_report"
  - "report_get_items"
  - "report_get_styles"
  - "report_get_deck"
  - "report_get_slides"
  - "report_get_slide_details"
  - "report_save_html_slide"
  - "report_save_html_deck"
  - "report_validate_html_deck"
  - "report_resync_html_deck_slides_json"
  - "report_export_deck"
  - "report_replace_slide"
  - "report_patch_html_slide"
  - "report_bind_slide_asset"
  - "datahub_get_items"
  - "datahub_get_item"
  - "references_get_images"
  - "terminal_exec"
  - "file_read"
  - "file_read_lines"
---

# PPTX / Presentation Skill（EasyIdea）

Use this skill whenever a `.pptx` file, slide deck, report deck, template deck, speaker notes, or presentation export is involved. EasyIdea-authored resources sit next to this file: `create-pptxgenjs.md`（用 pptxgenjs + bun 生成有设计感的 deck）, `edit-existing.md`（python-pptx 与 XML 修改已有文件/模板）, `templates/deck_starter.mjs`, `scripts/*.py`, and `LICENSE.txt`.

## OpenCode Only
- OpenCode must do all design judgment, planning, slide narrative, content organization, rewriting, visual critique, and repair decisions in the visible session.
- MCP, office, report, file, terminal, and Hub tools are deterministic executors only. They must not call another AI model or hide nested AI reasoning inside the tool. OpenCode Task / subtask is the only exception.
- If a tool needs an explanation, rationale, recommendation, visual decision, chart interpretation, or rewritten copy, produce that reasoning in OpenCode first and pass only deterministic inputs to the tool.

## EasyIdea HTML-first Report Workflow
- For new EasyIdea reports or high-quality PPT generation, first call report_get_styles to read the current report theme, allowed CSS, sizing rules, and HTML-first constraints.
- Build the complete deck plan in OpenCode before saving slides: audience, storyline, slide list, visual motif, palette, chart/table/image needs, and QA checklist.
- Create or replace the first slide with report_save_html_slide using mode `replace`; add later slides with mode `append`. Prefer one intentional HTML slide at a time so each slide can be inspected and repaired.
- For small deterministic imports or already prepared source directories, report_save_html_deck is acceptable, but still validate the deck afterward.
- After saving, call report_get_slides or report_get_slide_details to confirm the real stored slide order and content. Use report_validate_html_deck before export and whenever layout may be fragile.
- Export only after validation with report_export_deck or office_pptx_export_report. If export returns warnings, errors, or no outputPath, report that honestly and keep repairing instead of claiming success.
- Legacy report_get_template / report_save_ai_slides / report_insert_slide are compatibility tools for old slidesJson data. Do not use them for new high-quality report generation unless the user explicitly asks to repair legacy slidesJson.
- office_pptx_create is a plain-text fallback ONLY (fixed Arial + fixed palette; it silently DISCARDS any palette/font/image/chart you plan — your design will not appear in the file). It may be used ONLY when the user explicitly asks for a plain text-only deck (e.g. 纯文字/无样式/plain text). Words like 简单介绍/快速做一个/测试一下/简单一点 are NOT consent for an unstyled deck — they still REQUIRE the pptxgenjs route in `create-pptxgenjs.md` (run with bun). Deciding on your own that "simple request = plain tool is enough" is a quality failure.
- When calling office_pptx_create, put every piece of body text into `bullets` (string[]); only title/subtitle/bullets render as visible text and an all-empty deck is rejected. After creation, always verify with office_pptx_read that each slide has non-empty text before reporting success.

## Related Reference Files
- MUST read `create-pptxgenjs.md` in this skill directory before creating any standalone `.pptx`: workspace setup, canvas grid, palettes, fonts, pptxgenjs API, CJK pitfalls, and the QA checklist. Styled/presentable decks MUST follow its pptxgenjs route; never settle for plain bullet output. Nothing is preinstalled: create a temp workspace, `bun add pptxgenjs`, copy `templates/deck_starter.mjs` as the starting script, and run it with `bun`.
- MUST read `edit-existing.md` before editing an existing deck or company template (python-pptx recipes for text, placeholders, charts, pictures, notes, deleting/moving/duplicating slides, and the unpack → edit XML → pack route). Python helpers need `python -m pip install python-pptx` first.
- `scripts/ooxml.py unpack|pack|validate`: unpack to indented XML, pack back (content types first), and validate the package (ZIP integrity, XML well-formedness, content types, relationships, dangling rIds, slide ids, slide layouts).
- `scripts/pptx_outline.py deck.pptx [--json] [--check]`: titles, text, tables, charts, images and notes per slide; `--check` reports empty slides, leftover placeholder text, off-slide shapes, overlapping objects, probable text overflow, and text-only slides.
- `scripts/pptx_render.py deck.pptx`: slide thumbnails and a contact sheet through LibreOffice → PDF → PNG (exit code 3 when LibreOffice or a PDF renderer is missing).

## Quality Bar
- Do not create plain white bullet stacks. Every non-transition slide needs a real visual element: chart, table, diagram, image, icon system, map, timeline, comparison grid, process flow, or strong statistical callout.
- Choose a topic-specific palette and visual motif. Avoid generic blue defaults unless the topic truly calls for them.
- Vary slide layouts across the deck while keeping alignment, spacing, typography, and color logic consistent.
- Use real data displays where possible. Tables and charts must be readable, labeled, and directly tied to the slide message.
- Keep body text concise. Use speaker notes for supporting detail rather than cramming paragraphs onto slides.
- Leave meaningful margins and whitespace. Watch for text overflow, low contrast, wrapped headings colliding with decorative lines, and footers touching content.
- Do not use title-underlines or decorative accent lines that break when text wraps.
- Chinese text needs a CJK-capable font (e.g. Microsoft YaHei / PingFang SC) and a capacity check: one Chinese character is about one font-size wide.

## Workflow
1. Understand the user goal, project context, source material, and output type.
2. Load the PPTX skill, then read `create-pptxgenjs.md` (new deck) or `edit-existing.md` (existing deck/template) from the Skill directory.
3. Plan the deck narrative and visual system in OpenCode.
4. For EasyIdea reports, use report_get_styles -> report_save_html_slide* -> report_get_slides/report_get_slide_details -> report_validate_html_deck -> report_export_deck.
5. For existing PPTX input, read with office_pptx_read or `scripts/pptx_outline.py`; for template editing follow `edit-existing.md` and save to a new file unless overwrite was requested.
6. For standalone PPTX output, follow `create-pptxgenjs.md` and generate with a pptxgenjs script run by bun (temp workspace → `bun add pptxgenjs` → copy `templates/deck_starter.mjs` → `bun build.mjs out.pptx` → `python scripts/ooxml.py validate out.pptx` → `python scripts/pptx_outline.py out.pptx --check` → `python scripts/pptx_render.py out.pptx`). This is the default for EVERY deck request including "简单/快速/测试" ones. office_pptx_create is allowed only if the user explicitly asked for plain text-only slides, or bun/node/python all proved unavailable in this session (show the failed probe before falling back).

## Required QA Loop
- Assume the first render has issues. Inspect the stored deck or rendered output critically before saying it is done.
- Validate content order, missing text, placeholders, image/table/chart presence, and export readiness with the available report/office tools or `scripts/ooxml.py validate` + `scripts/pptx_outline.py --check`.
- When possible, render slides to images (`scripts/pptx_render.py`) and look for overlaps, clipped text, broken assets, low contrast, and blank slides.
- If any issue is found, fix at least the affected slide(s), then re-run validation or re-inspection once. Do not declare final success until a fix-and-verify cycle has completed.
- If validation cannot be run because an external dependency such as LibreOffice is missing, say exactly what was and was not verified.

## Guardrails
- EasyIdea 内置 Python 已在会话 PATH 上（也可用环境变量 EASYIDEA_PYTHON 取绝对路径），bun 也在 PATH 上。本技能目录 `scripts/` 下的 EasyIdea 脚本是处理真实 Office / PDF 文件的首选确定性路径（先 `--help` 看用法）；脚本缺第三方包时以退出码 3 结束并打印安装命令，按提示 `python -m pip install <包名>`（如 pypdf / pdfplumber / reportlab / pypdfium2 / python-pptx / openpyxl / pandas）后重跑；安装失败或离线时再回退到对应 MCP office 工具，并说明哪些步骤没有完成。
- 遵守 OpenCode Only：需要判断、规划、总结、改写或生成内容时，由可见 OpenCode 会话完成；MCP 工具只执行明确入参的确定性文件操作。
- MCP、office、file、terminal、report 等工具不得调用另一个 AI 模型，也不得把 AI 判断隐藏在工具内部；OpenCode 自己的 Task / subtask 是唯一例外。
- OpenCode 中 EasyIdea Domain MCP 工具带命名空间：直接调用时使用 easyidea-domain_<rawToolName>，不要调用裸 rawToolName，也不要把 rawToolName 改成 PascalCase。
- 优先查询通用注册表：缺少工具时先调用 easyidea-domain_mcp_list_groups / easyidea-domain_mcp_list_tools / easyidea-domain_mcp_get_tool_details，再用 easyidea-domain_mcp_call_tool 调用对应 raw toolId。
- 不要在回复里声称已创建、修改或导出文件，除非已经调用对应工具并拿到 success/outputPath。
- 所有路径必须使用真实绝对路径；不确定路径时先让用户确认，或先使用项目/文件工具定位。
- 若工具返回错误、替换数为0、LibreOffice不可用、文本被截断或视觉/公式校验不足，应把结构化结果交回给用户或继续通过 OpenCode 明确处理。
