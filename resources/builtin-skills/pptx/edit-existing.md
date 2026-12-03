# 修改已有 PPTX / 套用模板（EasyIdea）

适用于：改用户给的 deck、按公司模板做新页、替换文字/数据/图片、删页/调序/复制页、改备注。`<skill>` 指本技能目录。

## 1. 先读懂文件 / Read first

```bash
python <skill>/scripts/pptx_outline.py deck.pptx                 # 每页标题、文字、表格、图表、图片、备注
python <skill>/scripts/pptx_outline.py deck.pptx --json          # 加上版式名、占位符 type/idx、位置（英寸）
python <skill>/scripts/pptx_render.py deck.pptx --dpi 60         # 有 LibreOffice 时看缩略图，了解视觉风格
```

- 只要文字时也可以用 MCP 工具 `office_pptx_read`。
- 模板文件：先看它有哪些版式（`--json` 里每页的 `layout`）、占位符位置、配色和字体，新内容沿用这些，不要另起一套风格。
- `.ppt`（旧二进制格式）先转换成 `.pptx` 再处理（需要 LibreOffice）：

  ```bash
  python -c "import sys; sys.path.insert(0, r'<skill>/scripts'); from pathlib import Path; from ooxml import soffice_convert; print(soffice_convert(Path(r'旧.ppt'), Path(r'转换后'), 'pptx'))"
  ```

两条修改路线：**python-pptx**（文字、占位符、表格、图表数据、图片、备注、删页/调序/复制页，覆盖绝大多数需求）和 **XML 直改**（python-pptx 做不到的：主题色、SmartArt 文字、动画、特殊格式）。都改完后用 `ooxml.py validate` 和 `pptx_outline.py --check` 校验，再渲染看一遍。

修改一律另存为新文件（如 `原名-修改.pptx`），用户明确要求覆盖时才覆盖原文件。

## 2. python-pptx 常用操作

安装：`python -m pip install python-pptx`。

```python
import copy
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pptx.oxml.ns import qn
from pptx.util import Inches, Pt

prs = Presentation("deck.pptx")


def iter_shapes(shapes):
    """All shapes, including the ones inside groups."""
    for shape in shapes:
        if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
            yield from iter_shapes(shape.shapes)
        else:
            yield shape


def replace_in_text_frame(tf, old, new):
    """Replace text inside each paragraph. The paragraph keeps the formatting of its first run."""
    hits = 0
    for p in tf.paragraphs:
        full = "".join(r.text for r in p.runs)
        if old not in full or not p.runs:
            continue
        p.runs[0].text = full.replace(old, new)
        for r in p.runs[1:]:
            r._r.getparent().remove(r._r)
        hits += 1
    return hits


def replace_everywhere(prs, old, new):
    hits = 0
    for slide in prs.slides:
        for shape in iter_shapes(slide.shapes):
            if shape.has_text_frame:
                hits += replace_in_text_frame(shape.text_frame, old, new)
            if shape.has_table:
                for row in shape.table.rows:
                    for cell in row.cells:
                        hits += replace_in_text_frame(cell.text_frame, old, new)
    return hits


def set_run_font(run, typeface):
    """Set the font for Latin, East Asian and complex scripts (run.font.name sets Latin only)."""
    rpr = run._r.get_or_add_rPr()
    for tag in ("a:latin", "a:ea", "a:cs"):
        for el in rpr.findall(qn(tag)):
            rpr.remove(el)
    later = {qn(t) for t in ("a:sym", "a:hlinkClick", "a:hlinkMouseOver", "a:rtl", "a:extLst")}
    anchor = next((el for el in rpr if el.tag in later), None)
    for tag in ("a:latin", "a:ea", "a:cs"):  # schema order matters
        el = rpr.makeelement(qn(tag), {"typeface": typeface})
        rpr.append(el) if anchor is None else anchor.addprevious(el)


def delete_slide(prs, index):
    sld_ids = prs.slides._sldIdLst
    sld_id = sld_ids[index]
    prs.part.drop_rel(sld_id.rId)
    sld_ids.remove(sld_id)


def move_slide(prs, old_index, new_index):
    sld_ids = prs.slides._sldIdLst
    el = sld_ids[old_index]
    sld_ids.remove(el)
    sld_ids.insert(new_index, el)


def duplicate_slide(prs, index):
    """Append a copy of a slide. Pictures/media are shared with the original (fine);
    a copied chart also stays linked to the same chart part, so rebuild charts you will edit."""
    src = prs.slides[index]
    dst = prs.slides.add_slide(src.slide_layout)
    for ph in list(dst.placeholders):
        ph._element.getparent().remove(ph._element)
    rid_map = {}
    for rid, rel in src.part.rels.items():
        if rel.reltype.endswith(("/slideLayout", "/notesSlide")):
            continue
        if rel.is_external:
            rid_map[rid] = dst.part.relate_to(rel.target_ref, rel.reltype, is_external=True)
        else:
            rid_map[rid] = dst.part.relate_to(rel.target_part, rel.reltype)
    r_ns = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
    src_tree, dst_tree = src.shapes._spTree, dst.shapes._spTree
    for el in src_tree.iterchildren():
        if el.tag in (qn("p:nvGrpSpPr"), qn("p:grpSpPr"), qn("p:extLst")):
            continue
        new_el = copy.deepcopy(el)
        for node in new_el.iter():
            for key, value in node.attrib.items():
                if key.startswith(r_ns) and value in rid_map:
                    node.set(key, rid_map[value])
        dst_tree.insert_element_before(new_el, "p:extLst")
    bg = src._element.find(qn("p:cSld")).find(qn("p:bg"))
    if bg is not None:
        dst._element.find(qn("p:cSld")).insert(0, copy.deepcopy(bg))
    return dst


# --- examples -------------------------------------------------------------
print(replace_everywhere(prs, "2025", "2026"))               # 0 hits = nothing changed: say so

layout = next(l for l in prs.slide_layouts if l.name in ("Title and Content", "标题和内容"))
slide = prs.slides.add_slide(layout)                          # new slide from a template layout
for ph in slide.placeholders:                                 # idx/type tell which placeholder is which
    print(ph.placeholder_format.idx, ph.placeholder_format.type, ph.name)
slide.shapes.title.text = "新增页标题"
body = slide.placeholders[1].text_frame
body.text = "第一条"
p = body.add_paragraph()
p.text = "第二条（二级）"
p.level = 1

for shape in slide.shapes:                                   # chart: keep the design, swap the data
    if shape.has_chart:
        data = CategoryChartData()
        data.categories = ["Q1", "Q2", "Q3"]
        data.add_series("营收", (820, 905, 1068))
        shape.chart.replace_data(data)

pic = slide.shapes.add_picture("photo.png", Inches(5.5), Inches(1.5), width=Inches(3.5))   # height keeps ratio
slide.notes_slide.notes_text_frame.text = "演讲者备注"
move_slide(prs, len(prs.slides) - 1, 1)                       # make it slide 2
prs.save("deck-修改.pptx")
```

要点：

- `replace_in_text_frame` 会把一段里的多个 run 合并成一个，段内的局部格式（如某个词加粗）会丢。需要保留时，只改包含目标文字的那个 run，或走 XML 路线。
- 替换图片：记下旧图的 `left/top/width/height`，`shape._element.getparent().remove(shape._element)` 删除，再 `add_picture` 到同一位置（按比例缩放，必要时 `pic.crop_left` 等裁剪）。
- 表格：`cell.text = "..."` 会重置格式；要保格式就改 `cell.text_frame.paragraphs[0].runs[0].text`。增删行列 python-pptx 不支持，用 XML 复制 `a:tr`。
- 字体：`run.font.name` 只改西文；中文用上面的 `set_run_font`。字号 `run.font.size = Pt(16)`，颜色 `run.font.color.rgb = RGBColor(0x1F, 0x4E, 0x5F)`（`from pptx.dml.color import RGBColor`）。
- 新页优先用模板自带版式（`prs.slide_layouts`），不要在空白版式上手摆和模板不一致的标题框。
- python-pptx 保存时只写出仍被引用的部件，`delete_slide` 删掉的页和它的备注不会留在文件里。XML 路线手工删页时，没清掉的孤立页会被 `ooxml.py validate` 以警告列出。

## 3. XML 直改 / Raw XML route

```bash
python <skill>/scripts/ooxml.py unpack deck.pptx work/        # XML 已缩进，便于阅读和编辑
#   ……用文件编辑工具修改 work/ 下的 XML……
python <skill>/scripts/ooxml.py pack work/ deck-修改.pptx      # 去掉缩进、[Content_Types].xml 放首位，并自动校验
```

包结构速记：

- `ppt/presentation.xml`：`p:sldIdLst` 决定页序（`p:sldId` 的 `id` ≥ 256 且唯一，`r:id` 指向 `ppt/_rels/presentation.xml.rels` 里的关系）。
- `ppt/slides/slideN.xml`：一页的内容。`p:spTree` 下是形状：`p:sp`（文字/形状）、`p:pic`（图片）、`p:graphicFrame`（表格 `a:tbl` / 图表 `c:chart`）、`p:grpSp`（组合）。每个形状的 `p:cNvPr id` 在页内唯一。
- 文字：`p:txBody > a:p > a:r > (a:rPr, a:t)`。字号 `a:rPr sz="1800"` 是 18 pt（百分之一磅）；字体 `a:latin/a:ea/a:cs typeface`；中文要加 `lang="zh-CN"`。`a:t` 里的 `& < >` 必须转义。
- 位置：`a:xfrm > a:off x/y`、`a:ext cx/cy`，单位 EMU（1 英寸 = 914400，1 pt = 12700）。
- `ppt/slides/_rels/slideN.xml.rels`：本页用到的版式、图片、图表、备注。XML 里的 `r:embed` / `r:id` 必须在这里有同名 Id。
- `ppt/theme/theme1.xml`：主题色（`a:clrScheme`：dk1, lt1, dk2, lt2, accent1–6）和主题字体（`a:fontScheme` 的 `a:majorFont` / `a:minorFont`，中文在 `a:ea` 或 `a:font script="Hans"`）。改模板配色、字体改这里最彻底。

手工新增一页（能用 python-pptx 就别手工）需要同时改四处：新建 `ppt/slides/slideN.xml` 和它的 `_rels`（至少指向一个 slideLayout）；`[Content_Types].xml` 加 `Override PartName="/ppt/slides/slideN.xml"`（slide 内容类型）；`ppt/_rels/presentation.xml.rels` 加关系；`presentation.xml` 的 `p:sldIdLst` 加 `p:sldId`。漏一处 PowerPoint 就会提示修复。

编辑规则：

- 保持元素顺序（OOXML 对子元素顺序有要求），在已有元素旁边复制、修改，而不是从头写。
- 不要删除仍被引用的部件；删图片时同时删 `r:embed` 引用和对应关系。
- 每次 `pack` 后看校验结果：ERROR 必须修；“孤立页”“Override 指向不存在部件”这类 WARNING 一般不影响打开。

## 4. 修改后的检查 / After editing

1. `ooxml.py validate`（`pack` 已自动执行）无 ERROR。
2. `pptx_outline.py 新文件 --check`：确认替换生效（目标文字出现、旧文字消失）、页数和页序正确、无新的版面问题。
3. `pptx_render.py 新文件`：看改动过的页，文字没有溢出、图片没有变形。
4. 回复里列出改了哪些页、哪些内容，以及没能做到的部分。
