# 用 pptxgenjs 生成有设计感的幻灯片（EasyIdea）

适用于“做一份 PPT / 演示文稿 / 汇报 deck”且产物是独立 `.pptx` 文件的请求。EasyIdea 报告模块里的报告走 HTML-first 流程（见 SKILL.md），不走这里。`<skill>` 指本技能目录。

## 1. 流程 / Workflow

1. **先规划，后写代码**（在 OpenCode 里完成）：受众与目的 → 叙事主线（每页一句结论式标题）→ 页面清单（每页的版式和视觉元素）→ 配色与字体 → 需要的数据、图片、图表。
2. **临时工作区**（不要放进用户项目目录，除非用户要求）：

   ```bash
   mkdir -p "$TMP/easyidea-deck" && cd "$TMP/easyidea-deck"      # PowerShell: $env:TEMP\easyidea-deck
   bun init -y
   bun add pptxgenjs                     # 需要图标时再加：bun add react-icons react react-dom sharp
   cp <skill>/templates/deck_starter.mjs build.mjs
   ```

3. **改 `build.mjs`**：替换 `THEME` 和文件末尾的示例页面调用；需要新版式就照着已有的配方函数写。
4. **生成**：`bun build.mjs "D:/绝对路径/输出.pptx"`。
5. **检查**（每次生成后都做）：

   ```bash
   python <skill>/scripts/ooxml.py validate 输出.pptx            # 包结构：zip、XML、内容类型、关系、rId
   python <skill>/scripts/pptx_outline.py 输出.pptx --check      # 文字大纲 + 版面问题（溢出、越界、重叠、占位文字）
   python <skill>/scripts/pptx_render.py 输出.pptx --dpi 60      # 有 LibreOffice 时渲染缩略图和总览图
   ```

   打开 `contact-sheet.png` 逐页看。发现问题 → 改脚本 → 重新生成 → 再检查，至少完成一轮“修复并复查”。

## 2. 画布与网格 / Canvas

- `pptx.layout = 'LAYOUT_16x9'`：10 × 5.625 英寸（模板默认）。`'LAYOUT_WIDE'`：13.333 × 7.5 英寸（PowerPoint 新建默认）。所有坐标、尺寸单位都是英寸。
- 外边距 ≥ 0.4 in；标题区约 y 0.3–1.0；正文区 y 1.1–5.1；页脚 y ≥ 5.2。同一份 deck 的标题位置、边距、页脚保持一致。
- 元素之间留 0.2–0.3 in 间距。对齐到同一组 x 坐标（如 0.5 / 5.25），不要每页随手摆。

## 3. 设计系统 / Design system

- **配色**：一个主色（大面积，60–70%）、一两个辅助色、一个强调色（只用于重点数字或一处高亮）。按主题选色，不要默认蓝色：
  - 科研/医学：深青 `1F4E5F` + 浅灰青 `E8EFF1` + 橙 `E07A3F`
  - 金融/经营：海军蓝 `1B2A41` + 米白 `F4F1EA` + 金 `C9A227`
  - 环境/农业：森林绿 `2F5D50` + 浅绿 `E3EFE6` + 赭石 `B5651D`
  - 科技/产品：近黑 `16181D` + 冷灰 `E9ECF1` + 电光蓝 `2F6BFF`
  - 教育/人文：砖红 `9E3B2E` + 暖白 `FAF6F0` + 墨绿 `2E4A3F`
- 颜色写 6 位十六进制、**不带 `#`**。文字与背景对比要足够（深底配白字，浅底配深灰字）。
- **字体**：标题和正文各一种即可。中文用 `Microsoft YaHei`（微软雅黑）、`DengXian`（等线）、`SimHei`；macOS 用户用 `PingFang SC`。pptxgenjs 会把 `fontFace` 同时写进西文、东亚、复杂文种三个槽位，中文能正确显示。
- **字号**：封面标题 36–44；页标题 22–28；正文 14–18；图表标签 10–12；脚注 9–10。正文不小于 12。
- **每页都要有视觉元素**（过渡页除外）：图表、表格、图片、流程/时间线、对比格、大数字卡片之一。不要整页项目符号。
- 版式要有变化：标题页、章节页、左文右图、图表+结论、大数字、表格、对比、流程，轮换使用，但对齐和配色规则保持一致。
- 不要用会随标题换行而错位的“标题下划线/装饰短线”；需要强调时用色块或竖线。

## 4. API 速查 / pptxgenjs cheat sheet

```js
// API reference only: the positions below overlap on purpose. Build real slides from the
// recipes in templates/deck_starter.mjs.
import pptxgen from 'pptxgenjs'
const pptx = new pptxgen()
pptx.layout = 'LAYOUT_16x9'
pptx.title = '标题'                              // 文档属性
pptx.defineSlideMaster({ title: 'CONTENT', background: { color: 'FFFFFF' },
  objects: [{ rect: { x: 0, y: 5.35, w: 10, h: 0.02, fill: { color: 'E8EFF1' } } }],
  slideNumber: { x: 9.0, y: 5.37, w: 0.6, h: 0.25, fontSize: 9, color: '5F6B70', align: 'right' } })

const slide = pptx.addSlide({ masterName: 'CONTENT' })
slide.background = { color: 'F7F9FA' }          // 或 { path: '绝对路径.png' }

// 文字：单段或多段（run 数组）
slide.addText('一句结论式标题', { x: 0.5, y: 0.3, w: 9, h: 0.7, fontFace: 'Microsoft YaHei', fontSize: 26, bold: true, color: '1E2A30', margin: 0 })
slide.addText([
  { text: '第一点', options: { bullet: true, breakLine: true } },
  { text: '第二点（缩进）', options: { bullet: true, indentLevel: 1, breakLine: true } },
  { text: '强调', options: { bold: true, color: 'E07A3F' } }
], { x: 0.5, y: 1.2, w: 4.6, h: 3.6, fontSize: 16, valign: 'top', paraSpaceAfter: 6, lineSpacingMultiple: 1.1 })
slide.addText('链接', { x: 0.5, y: 5, w: 2, h: 0.3, hyperlink: { url: 'https://example.com' } })

// 形状
slide.addShape(pptx.ShapeType.roundRect, { x: 5.4, y: 1.2, w: 4.1, h: 3.6, fill: { color: 'E8EFF1' }, line: { color: 'E8EFF1' }, rectRadius: 0.08 })
slide.addShape(pptx.ShapeType.line, { x: 1, y: 3, w: 3, h: 0, line: { color: '1F4E5F', width: 2, endArrowType: 'triangle' } })

// 图片：用绝对路径或 base64；sizing 防止拉伸变形
slide.addImage({ path: 'D:/assets/photo.jpg', x: 5.4, y: 1.2, w: 4.1, h: 3.6, sizing: { type: 'cover', w: 4.1, h: 3.6 } })

// 表格：首行表头；colW 之和 = w
slide.addTable([
  [{ text: '区域', options: { bold: true, color: 'FFFFFF', fill: { color: '1F4E5F' } } }, { text: '营收', options: { bold: true, color: 'FFFFFF', fill: { color: '1F4E5F' }, align: 'right' } }],
  ['华东', { text: '512', options: { align: 'right' } }]
], { x: 0.5, y: 1.2, w: 9, colW: [6, 3], fontSize: 13, rowH: 0.36, border: { type: 'solid', pt: 0.5, color: 'D5DDE0' } })

// 图表：values 必须是数字，labels 与 values 等长
slide.addChart(pptx.ChartType.bar, [{ name: '营收', labels: ['Q1', 'Q2', 'Q3'], values: [820, 905, 1068] }], {
  x: 0.5, y: 1.15, w: 6, h: 3.9, barDir: 'col', chartColors: ['1F4E5F'],
  showValue: true, dataLabelFormatCode: '#,##0', valAxisLabelFormatCode: '#,##0',
  catAxisLabelFontFace: 'Microsoft YaHei', catAxisLabelFontSize: 11, valGridLine: { color: 'E6E6E6', size: 0.5 },
  showLegend: false })
// 其它类型：line / pie / doughnut / area / scatter / radar；多系列直接放多个对象；
// 百分比：values 用 0–1 的小数，dataLabelFormatCode: '0%'；饼图用 showPercent: true

slide.addNotes('演讲者备注：这一页要讲的细节')
await pptx.writeFile({ fileName: 'D:/output/deck.pptx' })
```

## 5. 中文与常见坑 / CJK and pitfalls

- **容量估算**：一个汉字约等于 1 个字号宽度，西文字母约 0.55。宽 4.6 in 的框在 16 pt 下一行约放 `4.6 × 72 / 16 ≈ 20` 个汉字。模板里的 `fitFontSize()` 按这个规则自动选字号；算出来到了下限还放不下，就删字或拆页，不要继续缩小。
- `fit: 'shrink'` / `autoFit` 只是写入标记，PowerPoint 要等用户编辑时才缩字，LibreOffice 渲染也不一定一致。不要依赖它们解决溢出。
- 中文字体一般没有真正的粗体和斜体，`bold` 是模拟加粗；不要给中文用 `italic`。
- 标点：中文句子用全角标点（，。：；），数字和英文用半角。标题末尾不加句号。
- 多段文字用 run 数组加 `breakLine: true`，或在字符串里写 `\n`；不要用很多空格对齐。
- **不要共用选项对象**：pptxgenjs 可能会改写传入的 options（例如阴影、颜色换算），两个元素共用一个对象会出错或生成损坏的文件。每次调用都写新的对象字面量或用工厂函数。
- 图片路径用绝对路径；SVG 先转 PNG（`bun add sharp` 后 `sharp('a.svg').png().toFile('a.png')`）。图标：`react-icons` + `react-dom/server` 渲染成 SVG 字符串，再用 sharp 转 PNG，`addImage({ data: 'image/png;base64,...' })`。
- 图表的数值必须是 number；字符串数值会生成坏图表。坐标轴标签字体要单独设置 `catAxisLabelFontFace` / `valAxisLabelFontFace`。
- 长表格：一页最多约 10–12 行；更长的拆页（`autoPage: true` 可自动分页，但生成后要检查每页表头）。
- 不要用 emoji 做图标，不同系统显示不一致。
- 写出路径所在文件夹必须存在；文件被 PowerPoint 打开时写入会失败，提示用户先关闭。

## 6. 交付前检查清单 / QA checklist

- [ ] `ooxml.py validate` 无 ERROR（pptxgenjs 生成的文件常有“Override for a missing part”警告，可忽略）。
- [ ] `pptx_outline.py --check` 无 error / warning；info 级的“text-only slide”逐页确认是否是过渡页。
- [ ] 页数、页序与规划一致；每页标题是结论句；没有遗留的示例文字。
- [ ] 渲染图里：没有文字溢出框、没有元素越出页面、没有重叠遮挡、对比度足够、图表有标签和单位。
- [ ] 数据与来源一致，没有编造数字；引用的数据在备注或脚注里注明来源。
- [ ] 无法渲染（没有 LibreOffice）时，在回复里说明“只做了结构和文字检查，未做视觉检查”。
