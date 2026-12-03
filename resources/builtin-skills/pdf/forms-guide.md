# PDF 表单填写指南（EasyIdea）

两条路线，先判断用哪条：

```bash
python <skill>/scripts/pdf_form_fields.py form.pdf --template values.json
```

- `"fillable": true`：有真正的表单字段（AcroForm）→ 路线 A。
- `"fillable": false`：只是印着方框和横线的“纸质表” → 路线 B（叠加文字）。
- `"xfa": true`：XFA 动态表单。只能填它附带的 AcroForm 部分；若字段为空，告诉用户需要用 Adobe Acrobat 打开，或改走路线 B。

字段名、选项和要填的内容由 OpenCode 判断；脚本只按 JSON 执行，不做推断。用户没给的信息不要编，空着并在回复里列出来。

## 路线 A：可填写字段 / Fillable fields

1. 读字段清单。每个字段有 `name`（完整名称，填值时用它）、`type`、当前 `value`、所在 `page` 和位置 `rectTopLeft`（左上原点，pt）。
   - `checkbox`：`onValue` 是“勾选”状态名（常见 `/Yes`、`/On`、`/1`）。
   - `radio`：`options` 是可选状态名，如 `["/male", "/female"]`。
   - `combo` / `list`：`options` 是 `{export, display}`，填 export 或 display 都可以；`editable: true` 的下拉框允许自由文本。
   - `maxLen`、`readOnly`、`required` 照字段要求处理。
2. 字段名看不出含义时（如 `Text1`、`fill_3`），用 `pdf_render.py form.pdf --pages N --grid 50` 渲染，对照 `rectTopLeft` 和旁边的标签文字确定每个字段对应什么。也可以用 `pdf_extract.py words form.pdf --pages N` 找到标签坐标再匹配。
3. 在 OpenCode 里写好 `values.json`（从 `--template` 生成的骨架改）：

   ```json
   {
     "applicant.name": "张三",
     "applicant.email": "zs@example.com",
     "agree": true,
     "gender": "female",
     "dept": "Sales"
   }
   ```

4. 填写并自动回读校验：

   ```bash
   python <skill>/scripts/pdf_form_fill.py form.pdf values.json filled.pdf
   python <skill>/scripts/pdf_form_fill.py form.pdf values.json final.pdf --flatten   # 定稿：值画进页面，字段删除
   ```

   - 先整体校验再写：未知字段名（会给出相近名称）、非法选项、只读字段、超长都会报出来，默认什么都不写；`--force` 只写合法部分。
   - 复选框和单选框由脚本直接切换状态；文本和下拉值交给 pypdf，并打开 NeedAppearances，让阅读器重建显示。
   - **含中文/日文/韩文的值**：不展平时，显示效果取决于阅读器是否重建外观（Acrobat、Chrome、EasyIdea 渲染都会；部分打印流程和老阅读器不会）。要保证任何地方都显示正确，用 `--flatten`：脚本用可嵌入的中文字体把值直接画到页面上，并按字段声明的边框/底色补画边框。展平后不能再编辑，先确认用户要的是“定稿”。
   - `verifyMismatches` 不为空 = 有值没写进去，修好再继续。
5. 渲染检查：`python <skill>/scripts/pdf_render.py filled.pdf --pages N`，逐项看值是否在框内、有没有截断。

## 路线 B：叠加文字 / Overlay on non-fillable forms

1. 定位。两种取坐标方法，单位都是 pt、原点在左上角：
   - 标签文字：`python <skill>/scripts/pdf_extract.py words form.pdf --pages 1 --match "姓名|日期|金额"`，得到每个标签的 `x0, top, x1, bottom`。答案一般写在标签右侧：`x = 标签 x1 + 4`，基线 `y ≈ 标签 bottom - 2`。
   - 方框和横线：`python <skill>/scripts/pdf_render.py form.pdf --pages 1 --dpi 100 --grid 25`，在带网格的图上读出框的位置；像素换算 `pt = px × 72 / dpi`。
2. 写 `spec.json`：

   ```json
   {
     "origin": "top-left",
     "font": "auto",
     "size": 11,
     "items": [
       {"page": 1, "x": 134, "y": 91.5, "text": "李四"},
       {"page": 1, "box": [152, 108, 330, 123], "text": "742.50", "align": "right"},
       {"page": 1, "box": [130, 142, 510, 202], "text": "多行说明会自动换行，放不下时逐步缩小字号", "valign": "top"},
       {"page": 1, "box": [140, 224, 152, 236], "check": true},
       {"page": 1, "x": 380, "y": 80, "image": "sign.png", "width": 120, "height": 40}
     ]
   }
   ```

   - `x, y`：文字基线起点。`box`：`[x0, top, x1, bottom]`，文字在框内换行，放不下时从 `size` 往下缩到 `minSize`（默认 6），仍放不下会截断并在 `warnings` 里报告。
   - `check: true`：在框中心画一个勾（矢量线条，不依赖字体）。
   - `image`：`x, y` 是图片左上角，按比例缩放进 `width × height`。签名、印章图片必须由用户提供，不要自己生成冒充签名。
   - `font: "auto"` 自动选可嵌入的中文字体；也可以写 `.ttf/.ttc` 路径。
   - `"origin": "bottom-left"` 时用 PDF 原生坐标（y 向上）。
3. 执行并检查：

   ```bash
   python <skill>/scripts/pdf_overlay.py form.pdf spec.json filled.pdf
   python <skill>/scripts/pdf_render.py filled.pdf --pages 1 --dpi 110
   ```

   看渲染图：每个值是否落在正确的格子里、没有压线、没有越界。有偏差就改坐标重跑（最多调两三轮；仍对不准就告诉用户哪几项需要手工调整）。
4. 带 `/Rotate` 的页面：坐标按“未旋转”的页面计算，脚本会提示，务必看渲染图确认。

## 常见问题

- 同名字段出现在多页（如每页页眉的“姓名”）：它们共享一个值，填一次即可。
- 日期、金额格式：按表格上的提示格式写（如 `2026-11-23`、`¥1,234.00`），不确定时问用户。
- 用户要“签名”：只能放用户提供的签名图片；数字签名（证书签章）不在本技能范围。
