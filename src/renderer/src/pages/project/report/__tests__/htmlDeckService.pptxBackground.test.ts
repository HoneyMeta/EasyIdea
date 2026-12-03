import { afterEach, describe, expect, it } from 'vitest'

import {
  buildReportTableForPptxForTest,
  normalizeReportSlideHtmlDocument,
  resolveReportSlideBackgroundForPptxForTest
} from '../htmlDeckService'

const frames: HTMLIFrameElement[] = []

function loadFrameDocument(html: string): Document {
  const iframe = document.createElement('iframe')
  frames.push(iframe)
  document.body.appendChild(iframe)
  const frameDoc = iframe.contentDocument
  if (!frameDoc) throw new Error('iframe contentDocument unavailable')
  frameDoc.open()
  frameDoc.write(html)
  frameDoc.close()
  return frameDoc
}

function setRect(element: Element, rect: DOMRect): void {
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => rect
  })
}

describe('HTML deck PPTX background export', () => {
  afterEach(() => {
    while (frames.length) {
      frames.pop()?.remove()
    }
  })

  it('uses a white PPTX background when the slide body is transparent', () => {
    const html = normalizeReportSlideHtmlDocument({
      html: '<style>body{background:transparent;color:#111827}</style><h1>透明背景页</h1>'
    })
    const frameDoc = loadFrameDocument(html)

    expect(resolveReportSlideBackgroundForPptxForTest(frameDoc)).toEqual({ color: 'FFFFFF' })
  })

  it('preserves an explicit dark slide background', () => {
    const html = normalizeReportSlideHtmlDocument({
      html: '<body style="background:#0f172a;color:#f8fafc"><h1>深色背景页</h1></body>'
    })
    const frameDoc = loadFrameDocument(html)

    expect(resolveReportSlideBackgroundForPptxForTest(frameDoc)).toEqual({ color: '0F172A' })
  })

  it('promotes a full-slide root background to the PPTX slide background', () => {
    const html = normalizeReportSlideHtmlDocument({
      html: '<div class="slide" style="width:1280px;height:720px;background:#ffffff;color:#111827"><h1>白色根容器</h1></div>'
    })
    const frameDoc = loadFrameDocument(html)

    expect(resolveReportSlideBackgroundForPptxForTest(frameDoc)).toEqual({ color: 'FFFFFF' })
  })
})

describe('HTML deck PPTX table export', () => {
  afterEach(() => {
    while (frames.length) {
      frames.pop()?.remove()
    }
  })

  it('converts a visible HTML table into PPTX table rows and cell styles', () => {
    const html = normalizeReportSlideHtmlDocument({
      html: `
        <table id="metrics" style="width:1050px;border-collapse:collapse;font-family:Microsoft YaHei;font-size:18px">
          <tr style="background:#eff6ff;color:#2563eb">
            <th style="width:250px;font-weight:700;text-align:left;border-bottom:1px solid #bfdbfe">评价维度</th>
            <th style="width:335px;font-weight:700;text-align:left;border-bottom:1px solid #bfdbfe">目标指标</th>
            <th style="width:465px;font-weight:700;text-align:left;border-bottom:1px solid #bfdbfe">实验含义</th>
          </tr>
          <tr style="background:#f8fafc">
            <td style="background:#ffffff;color:#111827;font-weight:700;border-bottom:1px solid #e5e7eb">识别性能</td>
            <td style="color:#334155;border-bottom:1px solid #e5e7eb">与重型模型差距 &lt; 2%</td>
            <td style="color:#334155;border-bottom:1px solid #e5e7eb">验证轻量化不显著牺牲水声目标分类能力。</td>
          </tr>
        </table>`
    })
    const frameDoc = loadFrameDocument(html)
    const table = frameDoc.querySelector('#metrics')
    if (!table) throw new Error('metrics table not found')
    const tableRect = new DOMRect(80, 184, 1050, 108)
    const canvasRect = new DOMRect(0, 0, 1280, 720)
    setRect(table, tableRect)

    for (const [rowIndex, row] of Array.from(table.querySelectorAll('tr')).entries()) {
      setRect(row, new DOMRect(80, 184 + rowIndex * 54, 1050, 54))
      let left = 80
      for (const [cellIndex, cell] of Array.from(row.children).entries()) {
        const width = [250, 335, 465][cellIndex] || 250
        setRect(cell, new DOMRect(left, 184 + rowIndex * 54, width, 54))
        left += width
      }
    }

    const result = buildReportTableForPptxForTest(table, tableRect, canvasRect)

    expect(result?.rows).toHaveLength(2)
    expect(result?.rows[0]).toHaveLength(3)
    expect(result?.rows[0][0].text).toBe('评价维度')
    expect(result?.rows[0][1].text).toBe('目标指标')
    expect(result?.rows[1][2].text).toBe('验证轻量化不显著牺牲水声目标分类能力。')
    expect(result?.rows[0][0].options).toMatchObject({
      bold: true,
      color: '2563EB',
      fill: { color: 'EFF6FF' },
      align: 'left'
    })
    expect(result?.rows[1][1].options).toMatchObject({
      fill: { color: 'F8FAFC' }
    })
    const colW = result?.options.colW as number[]
    expect(colW[0]).toBeCloseTo(250 / 96, 3)
    expect(colW[1]).toBeCloseTo(335 / 96, 3)
    expect(colW[2]).toBeCloseTo(465 / 96, 3)
    expect((result?.options.rowH as number[])[0]).toBeCloseTo(54 / 96, 3)
  })
})
