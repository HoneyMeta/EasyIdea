# PDF 处理指南（EasyIdea）

本指南配合同目录 `scripts/` 使用。下文的 `<skill>` 指本技能目录（`SKILL.md` 所在文件夹）。所有脚本都支持 `--help`；页码一律从 1 开始，写法如 `1-3,5,8-`、`last`、`5-1`（倒序）。

退出码约定：`0` 成功；`1` 检查未通过；`2` 参数或文件错误；`3` 缺依赖（按提示 `python -m pip install <包>` 后重跑）。

## 1. 先摸清文件 / Inspect first

```bash
python <skill>/scripts/pdf_info.py input.pdf
```

- 看 `pages`、每页尺寸（pt 与 mm）、`rotation`、`encrypted`、`hasAcroForm` / `formFields`、`hasXFA`。
- `likelyScannedPages`：有图片但几乎没有文字的页，基本是扫描件，文字抽取会是空的（见第 6 节）。
- 加密文件加 `--password`；没有密码就如实告诉用户，不要尝试破解。

## 2. 抽取文字与表格 / Extract text and tables

```bash
python <skill>/scripts/pdf_extract.py text   input.pdf --pages 1-5 --out text.md
python <skill>/scripts/pdf_extract.py tables input.pdf --pages 3 --format md
python <skill>/scripts/pdf_extract.py tables input.pdf --format csv --out tables/   # 每表一个 CSV（UTF-8 BOM，Excel 可直接打开）
```

- 引擎：装了 pdfplumber 就用它（阅读顺序和空格更好），否则用 pypdf。`--layout` 保留分栏的视觉排版，适合表格感强的页面。
- 表格：有框线的表用默认 `--strategy lines`；无框线（靠对齐）的表用 `--strategy text`。合并单元格会被拆开或留空，交付前对照原页核对。
- 双栏论文：pdfplumber 默认按阅读流抽取，仍可能左右栏交错；必要时按半页裁剪处理（`page.crop((0, 0, page.width / 2, page.height))`）。
- 已在“文献”模块里的论文优先用 `references_get_markdown` / `references_read_markdown`，不要重复抽取。

自己写 pdfplumber 代码时的常用写法：

```python
import pdfplumber
with pdfplumber.open("input.pdf") as pdf:
    page = pdf.pages[0]
    text = page.extract_text()                       # 整页文字
    words = page.extract_words()                     # 带坐标的词：x0, top, x1, bottom（左上原点，单位 pt）
    tables = page.extract_tables({"vertical_strategy": "lines", "horizontal_strategy": "lines"})
    region = page.within_bbox((0, 100, page.width, 400)).extract_text()   # 只取某个区域
```

## 3. 页面操作 / Page operations

```bash
python <skill>/scripts/pdf_pages.py merge   out.pdf a.pdf b.pdf:1-3 c.pdf:last
python <skill>/scripts/pdf_pages.py extract in.pdf out.pdf --pages 3,1,2     # 抽取并重排
python <skill>/scripts/pdf_pages.py delete  in.pdf out.pdf --pages 2,4
python <skill>/scripts/pdf_pages.py split   in.pdf parts/ --every 1          # 或 --ranges "1-3,4-9"
python <skill>/scripts/pdf_pages.py rotate  in.pdf out.pdf --degrees 90 --pages 2-3
```

- 永远写新文件，脚本拒绝覆盖输入文件。用户明确要求覆盖时，先写新文件、核对后再替换。
- 简单的合并/拆分/抽取/旋转也可以直接用 MCP 工具 `office_pdf_transform`，结果一样。
- 整文件合并会保留书签；按页挑选（`file.pdf:1-3`）不保留书签。

其它常见需求（pypdf）：

```python
from pypdf import PdfReader, PdfWriter
reader = PdfReader("in.pdf")
writer = PdfWriter(clone_from=reader)

writer.add_metadata({"/Title": "报告", "/Author": "张三"})                  # 元数据
writer.encrypt(user_password="open123", owner_password="owner456", algorithm="AES-256")  # 加密
stamp = PdfReader("watermark.pdf").pages[0]                                 # 水印：把一页叠到每页上
for page in writer.pages:
    page.merge_page(stamp, over=True)        # over=False 放到原内容下面
writer.write("out.pdf")
```

文字水印、页眉页脚、盖章文字可以直接用 `pdf_overlay.py`（见 `forms-guide.md`），不用自己写。

## 4. 新建 PDF / Create from scratch (reportlab)

先在 OpenCode 里定好结构和文字，再用脚本确定性生成。版面复杂、以文字为主的长文档，先考虑做成 Word（`内置 Skill · DOCX / Word`）再导出 PDF；需要精确版面或批量生成时用 reportlab。

```python
import sys
sys.path.insert(0, r"<skill>/scripts")
from pdf_fonts import register_cjk_font          # 选一个能嵌入的中文 TrueType 字体
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

FONT = register_cjk_font()
body = ParagraphStyle("body", fontName=FONT, fontSize=10.5, leading=16, wordWrap="CJK")
h1 = ParagraphStyle("h1", parent=body, fontSize=16, leading=22, spaceAfter=6)

def footer(canvas, doc):
    canvas.setFont(FONT, 9)
    canvas.drawRightString(A4[0] - 20 * mm, 12 * mm, f"第 {doc.page} 页")

doc = SimpleDocTemplate("report.pdf", pagesize=A4, leftMargin=20 * mm, rightMargin=20 * mm,
                        topMargin=20 * mm, bottomMargin=20 * mm, title="季度报告", author="EasyIdea")
table = Table([["指标", "数值"], ["营收", "1,068"], ["毛利率", "34.1%"]], colWidths=[60 * mm, 40 * mm])
table.setStyle(TableStyle([
    ("FONTNAME", (0, 0), (-1, -1), FONT),
    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1F4E5F")),
    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#C8D0D4")),
    ("ALIGN", (1, 1), (1, -1), "RIGHT"),
]))
story = [Paragraph("季度报告", h1), Paragraph("正文段落……", body), Spacer(1, 6 * mm), table]
# story.append(Image("chart.png", width=150 * mm, height=90 * mm))
doc.build(story, onFirstPage=footer, onLaterPages=footer)
```

中文字体要点 / CJK fonts:

- reportlab 内置的 Helvetica / Times 没有中文字形，中文会变成黑块或空白。必须注册中文字体。
- `register_cjk_font()` 依次尝试 `EASYIDEA_CJK_FONT` 环境变量、Windows 的微软雅黑/黑体/宋体、macOS 的华文黑体、Linux 的文泉驿；字体会以子集方式**嵌入** PDF。
- reportlab 只能嵌入 TrueType 轮廓（多数 `.ttf`、`.ttc`）。CFF 轮廓的 `.otf` 和 Noto Sans CJK `.ttc` 不能用，会被跳过。
- 都找不到时退回内置 CID 字体 `STSong-Light`。它**不嵌入**，阅读器缺亚洲字体包时会替换或显示失败，交付前要提醒用户。
- 中英混排的段落用 `wordWrap="CJK"`，否则长中文段落不会自动换行。
- 粗体：中文字体通常没有独立粗体文件。需要时另外注册粗体字体（如 `msyhbd.ttc`），不要指望 `<b>` 自动变粗。

## 5. 页面转图片 / Render pages

```bash
python <skill>/scripts/pdf_render.py input.pdf --pages 1-2 --dpi 110 --out pages/
python <skill>/scripts/pdf_render.py filled.pdf --pages 1 --grid 50      # 叠加坐标网格（pt，左上原点）
```

- 渲染器按顺序选：pypdfium2（`python -m pip install pypdfium2`）→ 系统的 poppler `pdftoppm` → 用户已装的 PyMuPDF。PyMuPDF 是 AGPL 许可，不要替用户安装。
- 表单字段会按阅读器的方式画出来，所以可以直接检查填表结果。
- 像素换算成 pt：`pt = px × 72 / dpi`。
- 只渲染需要看的页，dpi 80–110 足够检查版面，读小字用 150。

## 6. 扫描件与 OCR

- 本技能不带 OCR。`pdf_info.py` 标记为 `likelyScanned` 的页，文字抽取结果为空或乱码，不要当成“文档没有内容”。
- 可行做法：用 `pdf_render.py` 渲染成图片，由当前 OpenCode 会话直接看图读取（模型支持图片时）；或请用户提供文字版、在本机 OCR 软件里处理后再交给你。
- 无论哪种方式，都要在回复里说明哪些页是看图读取的、可能有识别误差。

## 7. 交付前检查 / Before you report

- 输出文件存在，页数符合预期（`pdf_info.py` 或 `office_pdf_read`）。
- 改过的页渲染出来看一遍：文字没有被截断、没有黑块、位置对。
- 说清楚没有做到的部分（加密打不开、扫描页未识别、字体退回了非嵌入字体等）。
