---
name: "内置 Skill · PDF"
description: "读取 PDF、抽取文字与表格、合并拆分旋转删页、填写表单或在无字段表单上叠加文字、用 reportlab 新建 PDF、页面转图片，并与文献/写作/报告流程衔接。"
license: "AGPL-3.0-only (see LICENSE.txt)"
tools:
  - "office_pdf_read"
  - "office_pdf_transform"
  - "references_get_item"
  - "references_get_markdown"
  - "references_read_markdown"
  - "references_get_images"
  - "terminal_exec"
  - "file_read"
---

# PDF Skill（EasyIdea）

Use this skill when the task involves `.pdf` files: reading, page counting, metadata, text and table extraction, merging, splitting, extracting, deleting or rotating pages, filling forms, writing onto non-fillable forms, creating new PDFs, page images, scanned pages, or preparing PDF inputs for writing/report/reference workflows. EasyIdea-authored resources sit next to this file: `guide.md`（读取、抽取、页面操作、新建 PDF、转图片、中文字体）, `forms-guide.md`（可填写表单与无字段表单叠加）, `scripts/*.py`, and `LICENSE.txt`.

## OpenCode Only
- OpenCode must do all PDF interpretation, field mapping, form-answer selection, summarization, OCR judgment, and user-facing explanation in the visible session.
- MCP, office, file, terminal, and Hub tools are deterministic executors only. They must not call another AI model or hide nested AI reasoning inside the tool. OpenCode Task / subtask is the only exception.
- If a task requires deciding what a form field means, whether a page is scanned, or what text to add to a page, make that decision in OpenCode first and pass only deterministic inputs to the tool.

## EasyIdea Tooling
- Read PDF metadata/text preview with office_pdf_read.
- Transform PDFs with office_pdf_transform using operation merge, split, extract, or rotate.
- For literature PDFs already in References, prefer references_get_item / references_get_markdown / references_read_markdown / references_get_images before raw file tools.
- For writing PDF annotations, use writing_commit_pdf_annotation_changes only after real writing edits and compilation.
- Everything else (tables, word coordinates, page deletion/reordering, forms, overlays, new PDFs, page images) uses the bundled scripts below through the terminal. If a script or dependency cannot run, state the limitation.

## Bundled Scripts
- Run `python <this skill directory>/scripts/<name>.py --help` for options. Pages are 1-based (`1-3,5,8-`, `last`). Exit codes: 0 ok, 1 check failed, 2 bad input, 3 missing Python package (the message prints the `python -m pip install` command).
- `scripts/pdf_info.py`: page count, page sizes, rotation, metadata, encryption, form-field count, XFA, and scanned-page hints (JSON).
- `scripts/pdf_extract.py text|tables|words`: text per page (pdfplumber or pypdf), tables as Markdown/CSV/JSON, words with coordinates.
- `scripts/pdf_pages.py merge|extract|delete|split|rotate`: page operations into new files; it never overwrites the input.
- `scripts/pdf_form_fields.py`: fillable fields with names, types, values, options, checkbox on-states, page and position; `--template` writes a values skeleton.
- `scripts/pdf_form_fill.py`: checks and fills fields from JSON and reads them back; `--flatten` burns the values in with an embedded CJK-capable font.
- `scripts/pdf_overlay.py`: writes text, check marks and images at coordinates (non-fillable forms, stamps, labels) with automatic CJK font, wrapping and shrink-to-fit.
- `scripts/pdf_render.py`: pages to PNG (pypdfium2 or pdftoppm), optional coordinate grid for placement checks.
- `scripts/pdf_fonts.py`: `register_cjk_font()` for your own reportlab scripts.

## Related Reference Files
- MUST read `guide.md` in this skill directory before non-trivial PDF work: extraction quality, page operations, creating PDFs with reportlab, CJK fonts, scanned pages.
- MUST read `forms-guide.md` before filling any PDF form or writing onto a form.

## Quality Bar
- Always track exact page counts and 1-based page numbers. Do not guess page ranges.
- For merge/split/extract/rotate, write a new file unless the user explicitly asks to overwrite.
- For forms, first determine whether real fillable fields exist; use exact field names and option values. For non-fillable forms, take coordinates from word positions or a gridded page image and verify placement.
- For scanned PDFs, be honest about OCR status. Do not invent extracted text if office_pdf_read or the scripts return little or no text.
- New PDFs with Chinese/Japanese/Korean text must use an embedded CJK font (`register_cjk_font()`); say so if only the non-embedded fallback was available.
- For literature workflows, keep PDF-derived claims tied to References markdown, page images, or explicit extraction results.

## Workflow
- For reading or extraction: call office_pdf_read (or `scripts/pdf_info.py`) first and check pageCount, preview.truncated and scanned-page hints; use `scripts/pdf_extract.py` for tables and long text.
- For page operations: use 1-based page numbers or ranges like "1-3,5"; always write to a new output path unless overwrite is explicit.
- For forms: follow `forms-guide.md`: list fields with `scripts/pdf_form_fields.py`, decide every value in OpenCode, fill with `scripts/pdf_form_fill.py` (fillable) or `scripts/pdf_overlay.py` (non-fillable), then render the pages with `scripts/pdf_render.py` and check them.
- For new PDFs: plan the content in OpenCode, then generate with a reportlab script as shown in `guide.md`.
- For scanned PDFs or OCR needs: render the pages with `scripts/pdf_render.py` and read them visually if the model can see images, or report that OCR is still needed; do not invent extracted text.

## Required QA Loop
- Confirm outputPath/outputPaths and pageCount after every transform.
- For form, overlay or creation work, render the affected pages and look at them; if visual validation cannot run, say exactly what was not verified.
- If validation finds misplaced text, invalid field values, missing pages, or unreadable output, repair the affected file and run one more inspection pass.

## Guardrails
- EasyIdea 内置 Python 已在会话 PATH 上（也可用环境变量 EASYIDEA_PYTHON 取绝对路径），bun 也在 PATH 上。本技能目录 `scripts/` 下的 EasyIdea 脚本是处理真实 Office / PDF 文件的首选确定性路径（先 `--help` 看用法）；脚本缺第三方包时以退出码 3 结束并打印安装命令，按提示 `python -m pip install <包名>`（如 pypdf / pdfplumber / reportlab / pypdfium2 / python-pptx / openpyxl / pandas）后重跑；安装失败或离线时再回退到对应 MCP office 工具，并说明哪些步骤没有完成。
- 遵守 OpenCode Only：需要判断、规划、总结、改写或生成内容时，由可见 OpenCode 会话完成；MCP 工具只执行明确入参的确定性文件操作。
- MCP、office、file、terminal、report 等工具不得调用另一个 AI 模型，也不得把 AI 判断隐藏在工具内部；OpenCode 自己的 Task / subtask 是唯一例外。
- OpenCode 中 EasyIdea Domain MCP 工具带命名空间：直接调用时使用 easyidea-domain_<rawToolName>，不要调用裸 rawToolName，也不要把 rawToolName 改成 PascalCase。
- 优先查询通用注册表：缺少工具时先调用 easyidea-domain_mcp_list_groups / easyidea-domain_mcp_list_tools / easyidea-domain_mcp_get_tool_details，再用 easyidea-domain_mcp_call_tool 调用对应 raw toolId。
- 不要在回复里声称已创建、修改或导出文件，除非已经调用对应工具并拿到 success/outputPath。
- 所有路径必须使用真实绝对路径；不确定路径时先让用户确认，或先使用项目/文件工具定位。
- 若工具返回错误、替换数为0、LibreOffice不可用、文本被截断或视觉/公式校验不足，应把结构化结果交回给用户或继续通过 OpenCode 明确处理。
