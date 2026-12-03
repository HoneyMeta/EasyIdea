import dayjs from 'dayjs'
import * as XLSX from 'xlsx'

/** `| --- | :-: |` style divider rows. */
const DIVIDER_ROW = /^\|[\s\-:| ]+\|$/

/**
 * Cells of a GFM table: rows must start and end with `|`; blank lines and
 * divider rows are skipped; cells are trimmed.
 */
export const parseMarkdownTable = (source: string): string[][] => {
  const rows: string[][] = []
  for (const raw of source.trim().split('\n')) {
    const line = raw.trim()
    if (!line || (DIVIDER_ROW.test(line) && !/[^|\-:\s]/.test(line))) continue
    if (!line.startsWith('|') || !line.endsWith('|')) continue
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((text) => text.trim())
    if (cells.length) rows.push(cells)
  }
  return rows
}

/** Column widths in characters: longest cell + 2, between 10 and 50. */
const columnWidths = (rows: string[][]) =>
  rows[0].map((_, col) => ({
    wch: Math.min(Math.max(Math.max(...rows.map((row) => (row[col] || '').length)) + 2, 10), 50)
  }))

/**
 * Saves a markdown table as `table_<timestamp>.xlsx` in a folder the user
 * picks. Resolves false when there is no table or the user cancels; throws
 * when writing fails.
 */
export const exportTableToExcel = async (source: string): Promise<boolean> => {
  const rows = parseMarkdownTable(source)
  if (rows.length === 0) return false

  const sheet = XLSX.utils.aoa_to_sheet(rows)
  sheet['!cols'] = columnWidths(rows)
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Sheet1')
  const bytes = new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx' }))

  const folder = await window.api.file.selectFolder({ title: 'Select folder to save Excel file' })
  if (!folder) return false
  const target = `${folder}/table_${dayjs().format('YYYY-MM-DD_HHmmss')}.xlsx`
  try {
    await window.api.file.write(target, bytes)
  } catch (error) {
    throw new Error(`Failed to write Excel file to ${target}: ${error}`)
  }
  return true
}
