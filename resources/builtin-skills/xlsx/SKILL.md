---
name: "内置 Skill · XLSX / Spreadsheet"
description: "读取、创建、修改和校验 Excel 工作簿：openpyxl 公式化建模与格式、pandas 分析、LibreOffice 重算并逐格列出公式错误。"
license: "AGPL-3.0-only (see LICENSE.txt)"
tools:
  - "office_xlsx_read"
  - "office_xlsx_write"
  - "office_xlsx_validate"
  - "datahub_add_item"
  - "datahub_update_item"
  - "terminal_exec"
  - "file_read"
---

# XLSX / Spreadsheet Skill（EasyIdea）

Use this skill when the task involves `.xlsx`, `.xlsm`, `.csv`, `.tsv`, workbook reading, spreadsheet creation, formulas, cleaning tabular data, financial models, workbook validation, or Excel deliverables. EasyIdea-authored resources sit next to this file: `guide.md`（openpyxl 建表与改表、公式、格式、图表、财务模型约定、pandas 分析、重算与校验）, `scripts/*.py`, and `LICENSE.txt`.

## OpenCode Only
- OpenCode must do all spreadsheet planning, data interpretation, formula design, model assumptions, chart/table judgment, cleaning decisions, and user-facing explanation in the visible session.
- MCP, office, file, terminal, and Hub tools are deterministic executors only. They must not call another AI model or hide nested AI reasoning inside the tool. OpenCode Task / subtask is the only exception.
- If a tool needs assumptions, labels, formulas, source notes, or a decision about whether data is valid, decide in OpenCode first and pass only deterministic workbook inputs to the tool.

## EasyIdea Tooling
- Read workbook structure and previews with office_xlsx_read.
- Create or update simple workbooks with office_xlsx_write using sheets, data, and cells; use openpyxl scripts (see `guide.md`) for styled workbooks, models, charts, and edits that must keep existing formatting.
- Validate formulas and error literals with office_xlsx_validate, and use the bundled scripts for real recalculation.
- For chart/table research artifacts inside EasyIdea, prefer DataHub tools first, then export spreadsheet files only when a real spreadsheet deliverable is required.

## Bundled Scripts
- Run `python <this skill directory>/scripts/<name>.py --help` for options.
- `scripts/xlsx_check.py book.xlsx [--hardcode-hints]`: package checks plus stored error values (#REF!, #DIV/0!, #VALUE!, #NAME?, #N/A, #NUM!, #NULL!) with sheet, cell and formula, #REF! inside formulas, references to missing sheets, broken defined names, formulas without a stored result, and optional hard-coded-number hints. No LibreOffice needed.
- `scripts/xlsx_recalc.py book.xlsx [--output copy.xlsx]`: recalculates every formula in headless LibreOffice (private profile, recalc on load) and lists each error cell with its formula; leaves the original untouched. Status `clean` / `has_errors` / `unverified` (no LibreOffice and no stored results).
- `scripts/ooxml.py unpack|pack|validate`: minimal XML-level edits for workbooks that openpyxl would damage, and package validation (sheet names, cell order, shared-string and style indexes, overlapping merges, relationships).

## Related Reference Files
- MUST read `guide.md` in this skill directory before creating or editing real XLSX files. Install Python deps first via `python -m pip install openpyxl` (and `pandas` for analysis); nothing is preinstalled.

## Quality Bar
- Prefer formulas over hardcoded calculated outputs whenever the user expects a spreadsheet model.
- Keep assumptions, raw inputs, calculations, and outputs clearly separated when creating analytical or financial workbooks.
- Preserve existing workbook conventions and template styling when editing an existing file. Do not impose a new house style unless requested.
- Financial-style models should distinguish editable hardcoded inputs from formulas (blue inputs, black formulas, green cross-sheet links) and show units in headers.
- A ready workbook must have zero known formula errors such as #REF!, #DIV/0!, #VALUE!, #N/A, #NAME?, #NUM!, and #NULL!.
- Never save a workbook opened with `data_only=True`; it replaces every formula with stale values.

## Workflow
- For analysis: call office_xlsx_read and inspect sheet names, ranges, preview rows, and formulaCells; use pandas for real analysis as shown in `guide.md`.
- For creation: put assumptions and raw inputs in separate cells or sheets, and use formulas instead of hardcoded calculated outputs when the user expects a model.
- For validation: run `scripts/xlsx_check.py` and `scripts/xlsx_recalc.py` (or office_xlsx_validate) before claiming the workbook is ready; if recalculation was not possible, state that formula recalculation was not independently performed.
- For financial-style models: keep user-editable hardcoded inputs visually distinguishable in the sheet data when formatting support is available.
- For messy CSV/TSV cleanup, normalize the data in OpenCode first, then write clean sheets deterministically; keep original data available when provenance matters.

## Required QA Loop
- Run `scripts/xlsx_check.py` and `scripts/xlsx_recalc.py` (or office_xlsx_validate) after creating or modifying workbooks with formulas.
- If formulas, sheet references, or external links changed, recalculate when LibreOffice is available and report the recalc status.
- If validation reports formula errors or suspicious missing formulas, repair the affected cells and run one more validation pass.

## Guardrails
- EasyIdea 内置 Python 已在会话 PATH 上（也可用环境变量 EASYIDEA_PYTHON 取绝对路径），bun 也在 PATH 上。本技能目录 `scripts/` 下的 EasyIdea 脚本是处理真实 Office / PDF 文件的首选确定性路径（先 `--help` 看用法）；脚本缺第三方包时以退出码 3 结束并打印安装命令，按提示 `python -m pip install <包名>`（如 pypdf / pdfplumber / reportlab / pypdfium2 / python-pptx / openpyxl / pandas）后重跑；安装失败或离线时再回退到对应 MCP office 工具，并说明哪些步骤没有完成。
- 遵守 OpenCode Only：需要判断、规划、总结、改写或生成内容时，由可见 OpenCode 会话完成；MCP 工具只执行明确入参的确定性文件操作。
- MCP、office、file、terminal、report 等工具不得调用另一个 AI 模型，也不得把 AI 判断隐藏在工具内部；OpenCode 自己的 Task / subtask 是唯一例外。
- OpenCode 中 EasyIdea Domain MCP 工具带命名空间：直接调用时使用 easyidea-domain_<rawToolName>，不要调用裸 rawToolName，也不要把 rawToolName 改成 PascalCase。
- 优先查询通用注册表：缺少工具时先调用 easyidea-domain_mcp_list_groups / easyidea-domain_mcp_list_tools / easyidea-domain_mcp_get_tool_details，再用 easyidea-domain_mcp_call_tool 调用对应 raw toolId。
- 不要在回复里声称已创建、修改或导出文件，除非已经调用对应工具并拿到 success/outputPath。
- 所有路径必须使用真实绝对路径；不确定路径时先让用户确认，或先使用项目/文件工具定位。
- 若工具返回错误、替换数为0、LibreOffice不可用、文本被截断或视觉/公式校验不足，应把结构化结果交回给用户或继续通过 OpenCode 明确处理。
