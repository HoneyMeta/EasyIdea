# Excel / XLSX 工作簿指南（EasyIdea）

`<skill>` 指本技能目录。依赖按需安装：`python -m pip install openpyxl pandas`。

## 1. 选路线 / Choose the route

| 任务 | 做法 |
|---|---|
| 看一眼结构、预览数据 | MCP `office_xlsx_read`（sheet、范围、预览行、公式单元格） |
| 数据分析、清洗、汇总 | pandas 读入分析；结果需要交付成表格时再用 openpyxl 写出 |
| 新建带公式/格式/图表的工作簿、财务模型 | openpyxl 脚本（第 2–5 节） |
| 只写几张简单数据表 | MCP `office_xlsx_write` 也可以 |
| 修改用户已有的工作簿 | openpyxl `load_workbook`（第 6 节）；对象复杂时 XML 小改 |
| 交付前校验 | `xlsx_check.py` + `xlsx_recalc.py`（第 8 节），或 MCP `office_xlsx_validate` |
| `.xls` / `.ods` 旧格式 | 先用 LibreOffice 转成 `.xlsx`（第 6 节末尾） |

## 2. 用公式，不要填算好的数 / Formulas, not pasted results

用户要的是“模型”或“能改的表”时，所有派生值都写成公式，让用户改输入后结果自动更新。

```python
from openpyxl import Workbook
from openpyxl.chart import BarChart, Reference
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.workbook.defined_name import DefinedName

wb = Workbook()
inputs = wb.active
inputs.title = "Inputs"
model = wb.create_sheet("Model")

INPUT_FONT = Font(name="Microsoft YaHei", color="0000FF")      # 蓝字 = 手填输入
LINK_FONT = Font(name="Microsoft YaHei", color="008000")       # 绿字 = 引用其它工作表
BODY_FONT = Font(name="Microsoft YaHei", color="000000")       # 黑字 = 本表公式
HEAD = Font(name="Microsoft YaHei", bold=True, color="FFFFFF")
HEAD_FILL = PatternFill("solid", fgColor="1F4E5F")
KEY_FILL = PatternFill("solid", fgColor="FFF2CC")              # 关键假设：浅黄底
thin = Side(style="thin", color="C8D0D4")

inputs.append(["参数", "数值", "单位", "来源"])
rows = [("基期营收", 1000, "万元", "2025 年报"), ("年增长率", 0.12, "%", "管理层假设"), ("毛利率", 0.35, "%", "行业均值")]
for r in rows:
    inputs.append(list(r))
for row in inputs.iter_rows(min_row=2, max_row=4, min_col=2, max_col=2):
    for cell in row:
        cell.font = INPUT_FONT
inputs["B3"].fill = KEY_FILL
inputs["B3"].number_format = "0.0%"
inputs["B4"].number_format = "0.0%"
wb.defined_names["growth"] = DefinedName("growth", attr_text="Inputs!$B$3")   # 命名区域，公式更易读

years = [2026, 2027, 2028, 2029, 2030]
model.append(["项目（万元）"] + [str(y) for y in years])          # 年份写成文本，避免显示成 2,026
model.append(["营收"])
model.append(["毛利"])
model.append(["毛利率检查"])
for i, _ in enumerate(years):
    col = get_column_letter(i + 2)
    prev = get_column_letter(i + 1)
    model[f"{col}2"] = "=Inputs!$B$2*(1+growth)" if i == 0 else f"={prev}2*(1+growth)"
    model[f"{col}3"] = f"={col}2*Inputs!$B$4"
    model[f"{col}4"] = f"=IF({col}2=0,0,{col}3/{col}2)"            # 防 #DIV/0!
    model[f"{col}2"].font = LINK_FONT if i == 0 else BODY_FONT
    for r in (2, 3):
        model[f"{col}{r}"].number_format = '#,##0.0;(#,##0.0);"-"'
    model[f"{col}4"].number_format = "0.0%"

for ws in (inputs, model):
    for cell in ws[1]:
        cell.font, cell.fill = HEAD, HEAD_FILL
        cell.alignment = Alignment(horizontal="center", vertical="center")
    for row in ws.iter_rows(min_row=1, max_row=ws.max_row, max_col=ws.max_column):
        for cell in row:
            cell.border = Border(top=thin, bottom=thin, left=thin, right=thin)
    ws.column_dimensions["A"].width = 16
    for c in range(2, ws.max_column + 1):
        ws.column_dimensions[get_column_letter(c)].width = 12
    ws.freeze_panes = "B2"

chart = BarChart()
chart.title = "营收预测（万元）"
chart.y_axis.title = "万元"
chart.add_data(Reference(model, min_col=2, max_col=6, min_row=2), from_rows=True, titles_from_data=False)
chart.set_categories(Reference(model, min_col=2, max_col=6, min_row=1))
chart.width, chart.height = 16, 8                                # 厘米
model.add_chart(chart, "A7")

wb.calculation.fullCalcOnLoad = True                             # Excel 打开时全部重算
wb.save("model.xlsx")
```

公式书写规则：

- 函数名用英文、参数分隔符用逗号（`=SUM(B2:B9)`），与 Excel 的界面语言无关。
- 跨表引用：`=Inputs!B2`；表名有空格或中文以外的特殊字符时加单引号：`='Raw Data'!B2`。
- 输入只写一次，其它地方都引用它；不要在公式里写死常数（`=B2*1.12` → `=B2*(1+growth)`）。
- 同一行的公式在各列保持同一种写法（只是列号变化），便于检查。
- 除法用 `IF(分母=0, 0, 分子/分母)` 或 `IFERROR(...)` 防错，但不要用 IFERROR 掩盖真实的引用错误。
- Excel 2010 以后新增的函数写进文件时要加 `_xlfn.` 前缀，否则打开是 `#NAME?`：`=_xlfn.XLOOKUP(...)`、`=_xlfn.IFS(...)`、`=_xlfn.TEXTJOIN(...)`、`=_xlfn.CONCAT(...)`、`=_xlfn.MAXIFS(...)`。`FILTER/SORT/UNIQUE` 等动态数组函数 openpyxl 写不好，改用 `INDEX/MATCH`、`SUMIFS`、`COUNTIFS`。
- 少用易失函数 `INDIRECT`、`OFFSET`、`TODAY`：难追踪、每次都重算。
- openpyxl 只写公式，不计算结果；文件里没有缓存值，pandas 或预览工具读到的是空值。需要核对结果时运行 `xlsx_recalc.py`。

## 3. 数字格式 / Number formats

| 用途 | `number_format` |
|---|---|
| 千分位整数 | `#,##0` |
| 两位小数 | `#,##0.00` |
| 负数加括号、零显示横线（财务） | `#,##0;(#,##0);"-"` |
| 百分比 | `0.0%`（单元格里存 0.123，不要存 12.3） |
| 人民币 / 美元 | `"¥"#,##0.00` / `"$"#,##0.00` |
| 金额单位 | 在表头写“（万元）”并把值换算好；不要用 `#,##0,` 这类缩放格式，容易误读 |
| 日期 | `yyyy-mm-dd`；时间 `yyyy-mm-dd hh:mm` |
| 年份 | 用文本或 `0`，不要用千分位 |
| 文本型编号（保留前导 0） | 写成字符串，或 `number_format = "@"` |

日期要写 `datetime.date` / `datetime.datetime` 对象，不要写成 `"2026/11/23"` 字符串。

## 4. 版面与样式 / Layout and style

- 表头一行，单位写进表头（“营收（万元）”）；冻结首行首列 `ws.freeze_panes = "B2"`。
- 列宽按内容设置：中文约 2 个宽度单位/字，`ws.column_dimensions["A"].width = 20`。
- 字体：中文用 `Microsoft YaHei`（微软雅黑）或 `DengXian`（等线），全表统一；不要混用很多字体和颜色。
- 对齐：文本左对齐、数字右对齐、表头居中；长文本 `Alignment(wrap_text=True)`。
- 合并单元格只用于标题，数据区不要合并（会破坏排序、筛选和公式填充）。
- 条件格式和数据验证：

  ```python
  from openpyxl.formatting.rule import CellIsRule
  from openpyxl.worksheet.datavalidation import DataValidation
  model.conditional_formatting.add("B4:F4", CellIsRule(operator="lessThan", formula=["0.3"], font=Font(color="C00000")))
  dv = DataValidation(type="list", formula1='"高,中,低"', allow_blank=True)
  inputs.add_data_validation(dv)
  dv.add("E2:E20")
  ```

- Excel 表对象（带筛选和样式的区域）：`from openpyxl.worksheet.table import Table, TableStyleInfo`，`ws.add_table(Table(displayName="Sales", ref="A1:D20", tableStyleInfo=TableStyleInfo(name="TableStyleMedium2", showRowStripes=True)))`。
- 图表：`BarChart` / `LineChart` / `PieChart` / `ScatterChart` + `Reference`；设标题、坐标轴标题和单位；图表放在数据旁边不遮挡数据（锚点如 `"H2"`）。

## 5. 财务模型约定 / Financial-model conventions

- 分表：`Inputs`（假设与原始数据）→ `Model` / `Calc`（计算）→ `Output` / `Summary`（结论与图表）。必要时加 `Sources`（数据来源）和 `Checks`（校验）。
- 颜色约定：**蓝字**手填输入；**黑字**本表公式；**绿字**引用其它工作表；**红字**引用外部文件；关键假设加**浅黄底**。在表内或首页注明这套约定。
- 每个输入写明单位和来源（链接、报告名、“管理层假设”）。不知道来源的数字要标“待确认”，不要编。
- 时间轴一行（年份/季度），每行一个指标，公式横向一致。
- 加校验行：资产 = 负债 + 权益、分项之和 = 合计，差值应为 0；`xlsx_recalc.py` 后核对它们确实为 0。
- 敏感性分析用公式驱动的数据表（行/列各一个假设），不要手工复制多份模型。

## 6. 修改已有工作簿 / Editing existing workbooks

```python
from openpyxl import load_workbook
wb = load_workbook("in.xlsx")                       # 保留公式
values = load_workbook("in.xlsx", data_only=True)   # 只读缓存的计算结果，用来查看，绝不能保存它
# .xlsm：load_workbook("in.xlsm", keep_vba=True)，另存仍用 .xlsm
ws = wb["Model"]
ws["B2"] = 1200
wb.save("in-修改.xlsx")
```

- **不要保存 `data_only=True` 打开的工作簿**：所有公式会被替换成旧的缓存值。
- `ws.insert_rows()` / `delete_rows()` / `insert_cols()` **不会更新公式、合并单元格、图表和定义名称中的引用**。需要插行时，在末尾追加，或插入后自己改写受影响的公式，再用 `xlsx_check.py` 检查。
- openpyxl 读写会丢失或改变：形状/文本框、切片器、迷你图、表单控件、部分图表与条件格式细节、外部链接缓存。打开前先看文件里有没有这些（`ooxml.py unpack` 后看 `xl/drawings`、`xl/slicers` 等），有的话告诉用户风险，或者只做 XML 层面的最小修改：

  ```bash
  python <skill>/scripts/ooxml.py unpack in.xlsx work/
  #   ……改 work/xl/worksheets/sheetN.xml 中的单元格（<c r="B2"><v>1200</v></c>；公式在 <f> 里，改公式后删掉旧的 <v>）……
  python <skill>/scripts/ooxml.py pack work/ in-修改.xlsx
  ```

  XML 里字符串一般存在 `xl/sharedStrings.xml`（单元格 `t="s"`，`<v>` 是序号）；新文字可以写成内联字符串 `<c r="A1" t="inlineStr"><is><t>文字</t></is></c>`。
- 保留原有样式：修改值不要重设字体和边框；新增行复制上一行的样式（`new.font = copy(old.font)` 等，`from copy import copy`）。
- `.xls` / `.ods` 先转换（需要 LibreOffice）：

  ```bash
  python -c "import sys; sys.path.insert(0, r'<skill>/scripts'); from pathlib import Path; from ooxml import soffice_convert; print(soffice_convert(Path(r'旧.xls'), Path(r'转换后'), 'xlsx'))"
  ```

## 7. 用 pandas 做分析 / Analysis with pandas

```python
import pandas as pd
sheets = pd.read_excel("data.xlsx", sheet_name=None)                 # {sheet 名: DataFrame}
df = pd.read_excel("data.xlsx", sheet_name="明细", header=0, dtype={"编号": str})   # 编号保留前导 0
csv = pd.read_csv("export.csv", encoding="utf-8-sig")                # Excel 导出的 CSV；乱码时试 encoding="gbk"
df["日期"] = pd.to_datetime(df["日期"], errors="coerce")
summary = df.groupby("区域", as_index=False).agg(营收=("金额", "sum"), 单数=("订单号", "nunique"))
pivot = df.pivot_table(index="区域", columns=df["日期"].dt.quarter, values="金额", aggfunc="sum", fill_value=0)
print(df.describe(include="all").T.head(20))                          # 先看缺失、类型、取值范围
```

- pandas 读不到公式结果之外的东西：openpyxl 刚生成、没算过的文件，公式列全是空。先 `xlsx_recalc.py --output 带结果.xlsx` 再读。
- `df.to_excel()` 只写数值，没有公式和格式。分析结果要交付成“能改的表”时，用 openpyxl 写公式；只交付静态结果时可以 `to_excel` 后再用 openpyxl 调格式。
- 清洗步骤（去重、补缺、单位换算、异常值处理）写进回复或单独的“说明”sheet，保留原始数据 sheet 不改，方便追溯。
- 给 Excel 用户的 CSV 用 `encoding="utf-8-sig"` 保存，否则中文在 Excel 里是乱码。

## 8. 重算与校验 / Recalculate and check

```bash
python <skill>/scripts/xlsx_check.py  model.xlsx --hardcode-hints   # 包结构 + 错误值 + 公式引用问题 + 硬编码提示，不需要 LibreOffice
python <skill>/scripts/xlsx_recalc.py model.xlsx                    # LibreOffice 无界面重算，列出每个错误单元格和公式
python <skill>/scripts/xlsx_recalc.py model.xlsx --output model-带结果.xlsx   # 另存一份带计算结果的副本
```

- `xlsx_recalc.py` 不改原文件；结果中 `status` 为 `clean` 才算通过，`has_errors` 要逐个修，`unverified`（没有 LibreOffice 且公式没有缓存值）要在回复里说明“公式未经独立重算”。
- 常见错误：`#REF!` 引用了删掉的行列或不存在的表；`#DIV/0!` 分母为 0；`#NAME?` 函数名拼错、缺 `_xlfn.` 前缀或引用了不存在的名称/工作表；`#VALUE!` 文本参与了运算；`#N/A` 查找不到；`#NUM!` 数值无效。
- LibreOffice 另存的副本带计算结果，但可能丢掉 LibreOffice 不支持的对象。交付文件一般仍用 openpyxl 生成的原文件（Excel 打开会自动重算）。
- MCP `office_xlsx_validate` 可以做同样的错误字面量检查；`attemptRecalc` 只是尝试调用 LibreOffice，以本技能脚本的结果为准。

## 9. 交付前检查清单 / QA checklist

- [ ] `xlsx_check.py` 无 PACKAGE ERROR、无 FORMULA 问题；`--hardcode-hints` 提示的单元格逐个确认是输入还是遗漏的公式。
- [ ] `xlsx_recalc.py` 结果 `clean`，校验行为 0，关键结果数量级合理。
- [ ] 输入、公式、链接的颜色约定一致；单位写在表头；数字格式统一。
- [ ] 冻结窗格、列宽合适，打开第一屏就能看懂；图表有标题、轴标题和单位。
- [ ] 没有编造的数据；来源写清楚；用户原有的数据和格式没有被意外改动。
