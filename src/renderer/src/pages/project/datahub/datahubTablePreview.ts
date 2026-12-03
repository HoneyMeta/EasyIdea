export interface DatahubTablePreviewSvgInput {
  csvText: string
  description?: string
  maxRows?: number
  title?: string
}

type WrappedCell = {
  lines: string[]
  raw: string
}

const DEFAULT_MAX_TABLE_PREVIEW_ROWS = 36
const MAX_TABLE_PREVIEW_COLUMNS = 8
const SVG_WIDTH = 1600
const PAGE_PADDING = 48
const TABLE_RADIUS = 18
const BODY_FONT_SIZE = 20
const HEADER_FONT_SIZE = 20
const LINE_HEIGHT = 27

function escapeXml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function normalizeCell(value: unknown): string {
  return String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function getTextUnits(value: string): number {
  return Array.from(String(value || '')).reduce((total, char) => {
    const code = char.codePointAt(0) || 0
    if (char === ' ') return total + 0.55
    if (code > 0x2e80) return total + 1.8
    if (/[A-Z0-9]/.test(char)) return total + 1.05
    return total + 0.92
  }, 0)
}

function wrapText(value: string, maxUnits: number, maxLines = 3): string[] {
  const normalized = normalizeCell(value)
  if (!normalized) return ['']

  const words = normalized.includes(' ') ? normalized.split(/(\s+)/).filter(Boolean) : Array.from(normalized)
  const lines: string[] = []
  let current = ''
  let currentUnits = 0

  for (const token of words) {
    const tokenUnits = getTextUnits(token)
    const nextUnits = currentUnits + tokenUnits
    if (current && nextUnits > maxUnits) {
      lines.push(current.trim())
      current = token.trimStart()
      currentUnits = getTextUnits(current)
    } else {
      current += token
      currentUnits = nextUnits
    }

    while (currentUnits > maxUnits && current.length > 1) {
      let slice = ''
      let sliceUnits = 0
      for (const char of Array.from(current)) {
        const charUnits = getTextUnits(char)
        if (slice && sliceUnits + charUnits > maxUnits) break
        slice += char
        sliceUnits += charUnits
      }
      lines.push(slice.trim())
      current = current.slice(slice.length).trimStart()
      currentUnits = getTextUnits(current)
    }

    if (lines.length >= maxLines) break
  }

  if (lines.length < maxLines && current.trim()) {
    lines.push(current.trim())
  }

  if (lines.length > maxLines) {
    lines.length = maxLines
  }

  if (lines.length === maxLines) {
    const sourceUnits = getTextUnits(normalized)
    const visibleUnits = lines.reduce((total, line) => total + getTextUnits(line), 0)
    if (sourceUnits > visibleUnits + 1) {
      lines[maxLines - 1] = `${lines[maxLines - 1].replace(/[,.，。;；:：、\s]+$/, '')}...`
    }
  }

  return lines.length > 0 ? lines : ['']
}

export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false

  const text = String(csvText || '').replace(/^\ufeff/, '')
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    const next = text[index + 1]

    if (char === '"') {
      if (inQuotes && next === '"') {
        cell += '"'
        index += 1
      } else {
        inQuotes = !inQuotes
      }
      continue
    }

    if (char === ',' && !inQuotes) {
      row.push(cell)
      cell = ''
      continue
    }

    if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && next === '\n') {
        index += 1
      }
      row.push(cell)
      if (row.some((value) => normalizeCell(value))) {
        rows.push(row)
      }
      row = []
      cell = ''
      continue
    }

    cell += char
  }

  row.push(cell)
  if (row.some((value) => normalizeCell(value))) {
    rows.push(row)
  }

  const columnCount = Math.min(MAX_TABLE_PREVIEW_COLUMNS, Math.max(1, ...rows.map((currentRow) => currentRow.length)))

  return rows.map((currentRow) =>
    Array.from({ length: columnCount }, (_, index) => normalizeCell(currentRow[index] ?? ''))
  )
}

function getColumnWidths(rows: string[][], columnCount: number): number[] {
  const availableWidth = SVG_WIDTH - PAGE_PADDING * 2
  const weights = Array.from({ length: columnCount }, (_, columnIndex) => {
    const samples = rows.slice(0, 16).map((row) => row[columnIndex] || '')
    const maxUnits = Math.max(...samples.map(getTextUnits), 6)
    return Math.max(7, Math.min(maxUnits, 32))
  })
  const totalWeight = weights.reduce((total, weight) => total + weight, 0) || 1

  return weights.map((weight) => Math.max(120, Math.round((availableWidth * weight) / totalWeight)))
}

function renderTextLines(lines: string[], x: number, y: number, className: string): string {
  const tspans = lines
    .map((line, index) => `<tspan x="${x}" y="${y + index * LINE_HEIGHT}">${escapeXml(line)}</tspan>`)
    .join('')
  return `<text class="${className}">${tspans}</text>`
}

export function buildDatahubTablePreviewSvg(input: DatahubTablePreviewSvgInput): string {
  const rows = parseCsvRows(input.csvText)
  if (rows.length === 0) {
    throw new Error('CSV data is empty')
  }

  const maxRows = Math.max(1, input.maxRows || DEFAULT_MAX_TABLE_PREVIEW_ROWS)
  const header = rows[0]
  const bodyRows = rows.slice(1, maxRows + 1)
  const truncatedRowCount = Math.max(0, rows.length - 1 - bodyRows.length)
  const columnCount = header.length
  const columnWidths = getColumnWidths([header, ...bodyRows], columnCount)
  const availableWidth = columnWidths.reduce((total, width) => total + width, 0)
  const scale = (SVG_WIDTH - PAGE_PADDING * 2) / availableWidth
  const normalizedColumnWidths = columnWidths.map((width) => Math.round(width * scale))

  const maxUnitsByColumn = normalizedColumnWidths.map((width) => Math.max(8, Math.floor((width - 32) / 12)))
  const wrappedHeader = header.map((cell, index) => ({
    raw: cell,
    lines: wrapText(cell || `Column ${index + 1}`, maxUnitsByColumn[index], 2)
  }))
  const wrappedRows: WrappedCell[][] = bodyRows.map((row) =>
    row.map((cell, index) => ({
      raw: cell,
      lines: wrapText(cell, maxUnitsByColumn[index], 3)
    }))
  )

  const title = normalizeCell(input.title || 'Table Preview')
  const description = normalizeCell(input.description || '')
  const titleHeight = description ? 112 : 82
  const headerHeight = Math.max(58, Math.max(...wrappedHeader.map((cell) => cell.lines.length)) * LINE_HEIGHT + 24)
  const bodyHeights = wrappedRows.map((row) =>
    Math.max(54, Math.min(122, Math.max(...row.map((cell) => cell.lines.length)) * LINE_HEIGHT + 24))
  )
  const footerHeight = truncatedRowCount > 0 ? 54 : 22
  const tableY = PAGE_PADDING + titleHeight
  const tableHeight = headerHeight + bodyHeights.reduce((total, height) => total + height, 0)
  const svgHeight = tableY + tableHeight + footerHeight + PAGE_PADDING

  let cursorY = tableY
  let tableContent = ''

  tableContent += `<rect x="${PAGE_PADDING}" y="${tableY}" width="${SVG_WIDTH - PAGE_PADDING * 2}" height="${tableHeight}" rx="${TABLE_RADIUS}" fill="#ffffff" stroke="#d8dee8" stroke-width="2"/>`
  tableContent += `<rect x="${PAGE_PADDING}" y="${tableY}" width="${SVG_WIDTH - PAGE_PADDING * 2}" height="${headerHeight}" rx="${TABLE_RADIUS}" fill="#edf3ff"/>`
  tableContent += `<path d="M ${PAGE_PADDING} ${tableY + headerHeight} H ${SVG_WIDTH - PAGE_PADDING}" stroke="#c8d3e3" stroke-width="2"/>`

  let cursorX = PAGE_PADDING
  for (let columnIndex = 0; columnIndex < columnCount; columnIndex += 1) {
    const width = normalizedColumnWidths[columnIndex]
    const textX = cursorX + 16
    const textY = cursorY + 32
    tableContent += renderTextLines(wrappedHeader[columnIndex].lines, textX, textY, 'header-text')
    if (columnIndex > 0) {
      tableContent += `<path d="M ${cursorX} ${tableY} V ${tableY + tableHeight}" stroke="#e4e9f2" stroke-width="1"/>`
    }
    cursorX += width
  }

  cursorY += headerHeight
  wrappedRows.forEach((row, rowIndex) => {
    const rowHeight = bodyHeights[rowIndex]
    const fill = rowIndex % 2 === 0 ? '#ffffff' : '#f8fafc'
    tableContent += `<rect x="${PAGE_PADDING}" y="${cursorY}" width="${SVG_WIDTH - PAGE_PADDING * 2}" height="${rowHeight}" fill="${fill}"/>`
    tableContent += `<path d="M ${PAGE_PADDING} ${cursorY + rowHeight} H ${SVG_WIDTH - PAGE_PADDING}" stroke="#edf1f6" stroke-width="1"/>`

    cursorX = PAGE_PADDING
    for (let columnIndex = 0; columnIndex < columnCount; columnIndex += 1) {
      const width = normalizedColumnWidths[columnIndex]
      const textX = cursorX + 16
      const textY = cursorY + 32
      tableContent += renderTextLines(row[columnIndex].lines, textX, textY, 'body-text')
      cursorX += width
    }
    cursorY += rowHeight
  })

  const footerText = truncatedRowCount > 0 ? `+ ${truncatedRowCount} more rows in CSV data source` : ''
  const descriptionBlock = description
    ? `<text class="subtitle" x="${PAGE_PADDING}" y="${PAGE_PADDING + 72}">${escapeXml(description)}</text>`
    : ''

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SVG_WIDTH}" height="${svgHeight}" viewBox="0 0 ${SVG_WIDTH} ${svgHeight}">`,
    '<style>',
    '.title{font:700 34px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;fill:#172033}',
    '.subtitle{font:400 20px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;fill:#64748b}',
    `.header-text{font:700 ${HEADER_FONT_SIZE}px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;fill:#172033}`,
    `.body-text{font:400 ${BODY_FONT_SIZE}px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;fill:#263244}`,
    '.footer{font:500 18px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;fill:#64748b}',
    '</style>',
    `<rect width="${SVG_WIDTH}" height="${svgHeight}" fill="#f6f8fb"/>`,
    `<text class="title" x="${PAGE_PADDING}" y="${PAGE_PADDING + 34}">${escapeXml(title)}</text>`,
    descriptionBlock,
    tableContent,
    footerText ? `<text class="footer" x="${PAGE_PADDING}" y="${cursorY + 36}">${escapeXml(footerText)}</text>` : '',
    '</svg>'
  ].join('')
}
