// Copyright (c) 2026 HoneyMeta (EasyIdea)
// SPDX-License-Identifier: AGPL-3.0-only
// Part of the EasyIdea built-in PPTX skill; see LICENSE.txt in the skill folder.
//
// Starter for a styled 16:9 deck built with pptxgenjs and run by bun.
//   mkdir deck-work && cd deck-work && bun init -y && bun add pptxgenjs
//   copy this file in, replace THEME + the slide calls at the bottom, then: bun deck_starter.mjs out.pptx
// Every helper builds fresh option objects: pptxgenjs may modify option objects it receives,
// so never share one options object between two add* calls.

import pptxgen from 'pptxgenjs'

// ---------------------------------------------------------------- theme (change per topic)
const THEME = {
  primary: '1F4E5F', // dominant colour: title bars, header cells
  accent: 'E07A3F', // one accent for emphasis only
  soft: 'E8EFF1', // light panel fill
  text: '1E2A30',
  muted: '5F6B70',
  bg: 'FFFFFF',
  chart: ['1F4E5F', 'E07A3F', '6A9FB5', 'B8C9CF', 'A35D2E'],
  // CJK-capable fonts. Windows: Microsoft YaHei / DengXian / SimHei; macOS: PingFang SC.
  // pptxgenjs writes the face for latin, East Asian and complex scripts alike.
  headFont: 'Microsoft YaHei',
  bodyFont: 'Microsoft YaHei'
}

const W = 10 // LAYOUT_16x9 = 10 x 5.625 in
const H = 5.625
const M = 0.5 // outer margin
const FOOTER_Y = 5.25

// ---------------------------------------------------------------- text sizing helpers
// Rough capacity check that treats CJK characters as 1 em and latin as ~0.55 em.
export function emWidth(text) {
  let w = 0
  for (const ch of String(text)) {
    const code = ch.codePointAt(0)
    const wide =
      (code >= 0x2e80 && code <= 0x9fff) || (code >= 0xac00 && code <= 0xd7af) || (code >= 0xff00 && code <= 0xffef)
    w += wide ? 1 : ch === ' ' ? 0.28 : 0.55
  }
  return w
}

// Largest font size (pt) between min and max that fits the lines into a w x h inch box.
export function fitFontSize(lines, w, h, max = 20, min = 11, lineHeight = 1.25) {
  const items = Array.isArray(lines) ? lines : [lines]
  for (let size = max; size >= min; size -= 1) {
    const widthPt = (w - 0.2) * 72
    let heightPt = 0
    for (const line of items) heightPt += Math.max(1, Math.ceil((emWidth(line) * size) / widthPt)) * size * lineHeight
    if (heightPt <= (h - 0.1) * 72) return size
  }
  return min // still too long: split the slide or cut words instead of going smaller
}

// ---------------------------------------------------------------- deck + master
export function createDeck({ title, author, footer }) {
  const pptx = new pptxgen()
  pptx.layout = 'LAYOUT_16x9'
  pptx.title = title
  pptx.author = author || 'EasyIdea'
  pptx.theme = { headFontFace: THEME.headFont, bodyFontFace: THEME.bodyFont }
  pptx.defineSlideMaster({
    title: 'CONTENT',
    background: { color: THEME.bg },
    objects: [
      { rect: { x: 0, y: FOOTER_Y + 0.1, w: W, h: 0.02, fill: { color: THEME.soft }, line: { color: THEME.soft } } },
      {
        text: {
          text: footer || title,
          options: {
            x: M,
            y: FOOTER_Y + 0.12,
            w: 7,
            h: 0.25,
            fontFace: THEME.bodyFont,
            fontSize: 9,
            color: THEME.muted
          }
        }
      }
    ],
    slideNumber: {
      x: W - M - 0.6,
      y: FOOTER_Y + 0.12,
      w: 0.6,
      h: 0.25,
      fontSize: 9,
      color: THEME.muted,
      align: 'right'
    }
  })
  return pptx
}

function addHeadline(slide, text) {
  const size = fitFontSize(text, W - 2 * M, 0.7, 26, 18)
  slide.addText(text, {
    x: M,
    y: 0.3,
    w: W - 2 * M,
    h: 0.7,
    fontFace: THEME.headFont,
    fontSize: size,
    bold: true,
    color: THEME.text,
    valign: 'middle',
    margin: 0
  })
}

// ---------------------------------------------------------------- slide recipes
export function titleSlide(pptx, { title, subtitle, note }) {
  const slide = pptx.addSlide()
  slide.background = { color: THEME.primary }
  slide.addShape(pptx.ShapeType.rect, {
    x: 0,
    y: 3.55,
    w: W,
    h: 0.06,
    fill: { color: THEME.accent },
    line: { color: THEME.accent }
  })
  slide.addText(title, {
    x: M,
    y: 1.3,
    w: W - 2 * M,
    h: 1.4,
    fontFace: THEME.headFont,
    fontSize: fitFontSize(title, W - 2 * M, 1.4, 40, 26),
    bold: true,
    color: 'FFFFFF',
    valign: 'bottom',
    margin: 0
  })
  if (subtitle) {
    slide.addText(subtitle, {
      x: M,
      y: 2.8,
      w: W - 2 * M,
      h: 0.6,
      fontFace: THEME.bodyFont,
      fontSize: 16,
      color: 'D6E3E7',
      margin: 0
    })
  }
  if (note) slide.addNotes(note)
  return slide
}

export function sectionSlide(pptx, { kicker, title }) {
  const slide = pptx.addSlide()
  slide.background = { color: THEME.soft }
  slide.addText(kicker, {
    x: M,
    y: 1.7,
    w: 3,
    h: 0.5,
    fontFace: THEME.bodyFont,
    fontSize: 14,
    color: THEME.accent,
    bold: true,
    margin: 0
  })
  slide.addText(title, {
    x: M,
    y: 2.2,
    w: W - 2 * M,
    h: 1.0,
    fontFace: THEME.headFont,
    fontSize: 32,
    bold: true,
    color: THEME.primary,
    margin: 0
  })
  return slide
}

// Bullets on the left, a visual (image path or a callout panel) on the right.
export function pointsWithVisual(pptx, { title, points, image, panel, note }) {
  const slide = pptx.addSlide({ masterName: 'CONTENT' })
  addHeadline(slide, title)
  const boxW = 4.6
  const boxH = 3.8
  const size = fitFontSize(points, boxW, boxH, 18, 12, 1.5)
  slide.addText(
    points.map((p) => ({ text: p, options: { bullet: { indent: 14 }, paraSpaceAfter: 8, breakLine: true } })),
    { x: M, y: 1.2, w: boxW, h: boxH, fontFace: THEME.bodyFont, fontSize: size, color: THEME.text, valign: 'top' }
  )
  const vx = M + boxW + 0.3
  const vw = W - vx - M
  if (image) {
    slide.addImage({ path: image, x: vx, y: 1.2, w: vw, h: boxH, sizing: { type: 'contain', w: vw, h: boxH } })
  } else if (panel) {
    slide.addShape(pptx.ShapeType.roundRect, {
      x: vx,
      y: 1.2,
      w: vw,
      h: boxH,
      fill: { color: THEME.soft },
      line: { color: THEME.soft },
      rectRadius: 0.08
    })
    slide.addText(panel.value, {
      x: vx,
      y: 1.7,
      w: vw,
      h: 1.4,
      fontFace: THEME.headFont,
      fontSize: 54,
      bold: true,
      color: THEME.accent,
      align: 'center'
    })
    slide.addText(panel.label, {
      x: vx + 0.3,
      y: 3.2,
      w: vw - 0.6,
      h: 1.2,
      fontFace: THEME.bodyFont,
      fontSize: 14,
      color: THEME.text,
      align: 'center',
      valign: 'top'
    })
  }
  if (note) slide.addNotes(note)
  return slide
}

// type: 'bar' | 'line' | 'pie' | 'doughnut' | 'area'; series: [{ name, labels, values }]
export function chartSlide(pptx, { title, type = 'bar', series, takeaway, numberFormat = '#,##0', note }) {
  const slide = pptx.addSlide({ masterName: 'CONTENT' })
  addHeadline(slide, title)
  const chartW = takeaway ? 6.2 : W - 2 * M
  const isPie = type === 'pie' || type === 'doughnut'
  slide.addChart(pptx.ChartType[type], series, {
    x: M,
    y: 1.15,
    w: chartW,
    h: 3.9,
    chartColors: THEME.chart.slice(0, isPie ? series[0].values.length : series.length),
    barDir: 'col',
    showLegend: series.length > 1 || isPie,
    legendPos: 'b',
    legendFontFace: THEME.bodyFont,
    legendFontSize: 11,
    showValue: !isPie,
    showPercent: isPie,
    dataLabelFontSize: 10,
    dataLabelFormatCode: numberFormat,
    catAxisLabelFontFace: THEME.bodyFont,
    catAxisLabelFontSize: 11,
    valAxisLabelFontSize: 10,
    valAxisLabelFormatCode: numberFormat,
    valGridLine: { color: 'E6E6E6', size: 0.5 },
    catGridLine: { style: 'none' }
  })
  if (takeaway) {
    slide.addShape(pptx.ShapeType.rect, {
      x: M + chartW + 0.3,
      y: 1.15,
      w: 0.06,
      h: 3.9,
      fill: { color: THEME.accent },
      line: { color: THEME.accent }
    })
    slide.addText(takeaway, {
      x: M + chartW + 0.5,
      y: 1.15,
      w: W - M - (M + chartW + 0.5),
      h: 3.9,
      fontFace: THEME.bodyFont,
      fontSize: fitFontSize(takeaway, W - M - (M + chartW + 0.5), 3.9, 18, 12),
      color: THEME.text,
      valign: 'middle'
    })
  }
  if (note) slide.addNotes(note)
  return slide
}

// rows[0] is the header row; numbers are right-aligned automatically.
export function tableSlide(pptx, { title, rows, colW, note }) {
  const slide = pptx.addSlide({ masterName: 'CONTENT' })
  addHeadline(slide, title)
  const width = W - 2 * M
  const body = rows.map((row, r) =>
    row.map((cell) => {
      const numeric = r > 0 && /^[-+]?[\d,.]+%?$/.test(String(cell))
      return {
        text: String(cell),
        options:
          r === 0
            ? { bold: true, color: 'FFFFFF', fill: { color: THEME.primary }, align: numeric ? 'right' : 'left' }
            : { color: THEME.text, fill: { color: r % 2 ? 'FFFFFF' : 'F4F7F8' }, align: numeric ? 'right' : 'left' }
      }
    })
  )
  slide.addTable(body, {
    x: M,
    y: 1.2,
    w: width,
    colW: colW || rows[0].map(() => width / rows[0].length),
    fontFace: THEME.bodyFont,
    fontSize: rows.length > 8 ? 11 : 13,
    rowH: 0.36,
    valign: 'middle',
    border: { type: 'solid', pt: 0.5, color: 'D5DDE0' },
    margin: 0.06
  })
  if (note) slide.addNotes(note)
  return slide
}

// Three or four big numbers with short labels.
export function statsSlide(pptx, { title, stats, note }) {
  const slide = pptx.addSlide({ masterName: 'CONTENT' })
  addHeadline(slide, title)
  const gap = 0.25
  const cardW = (W - 2 * M - gap * (stats.length - 1)) / stats.length
  stats.forEach((s, i) => {
    const x = M + i * (cardW + gap)
    slide.addShape(pptx.ShapeType.rect, {
      x,
      y: 1.4,
      w: cardW,
      h: 2.7,
      fill: { color: THEME.soft },
      line: { color: THEME.soft }
    })
    slide.addShape(pptx.ShapeType.rect, {
      x,
      y: 1.4,
      w: cardW,
      h: 0.07,
      fill: { color: i === 0 ? THEME.accent : THEME.primary },
      line: { color: i === 0 ? THEME.accent : THEME.primary }
    })
    slide.addText(s.value, {
      x,
      y: 1.8,
      w: cardW,
      h: 1.1,
      fontFace: THEME.headFont,
      fontSize: fitFontSize(s.value, cardW, 1.1, 44, 24),
      bold: true,
      color: THEME.primary,
      align: 'center'
    })
    slide.addText(s.label, {
      x: x + 0.15,
      y: 3.0,
      w: cardW - 0.3,
      h: 0.9,
      fontFace: THEME.bodyFont,
      fontSize: fitFontSize(s.label, cardW - 0.3, 0.9, 16, 11),
      color: THEME.text,
      align: 'center',
      valign: 'top'
    })
  })
  if (note) slide.addNotes(note)
  return slide
}

// ---------------------------------------------------------------- demo deck (replace)
if (import.meta.main) {
  const out = process.argv[2] || 'deck.pptx'
  const pptx = createDeck({ title: '示例：季度经营回顾', footer: 'EasyIdea · 示例' })
  titleSlide(pptx, { title: '季度经营回顾', subtitle: '2026 年第三季度 · 管理层简报', note: '开场 30 秒。' })
  statsSlide(pptx, {
    title: '三个关键数字',
    stats: [
      { value: '+18%', label: '营收同比增长' },
      { value: '92.4%', label: '订单准时交付率' },
      { value: '3 周', label: '新品上市周期缩短' }
    ]
  })
  chartSlide(pptx, {
    title: '营收逐季增长，Q3 增速最快',
    series: [{ name: '营收（万元）', labels: ['Q1', 'Q2', 'Q3'], values: [820, 905, 1068] }],
    takeaway: 'Q3 增长主要来自华东渠道的新客户，占新增营收的 61%。'
  })
  tableSlide(pptx, {
    title: '各区域表现',
    rows: [
      ['区域', '营收（万元）', '同比', '毛利率'],
      ['华东', '512', '+26%', '34.1%'],
      ['华北', '301', '+12%', '31.8%'],
      ['华南', '255', '+9%', '29.5%']
    ]
  })
  pointsWithVisual(pptx, {
    title: '下季度重点',
    points: ['把华东的渠道打法复制到华南', '交付率目标提高到 95%', '新品周期再缩短一周'],
    image: process.env.DEMO_IMAGE,
    panel: { value: '95%', label: 'Q4 准时交付率目标' }
  })
  await pptx.writeFile({ fileName: out })
  console.log(`wrote ${out}`)
}
