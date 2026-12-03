import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

import { loggerService } from '@logger'
import type {
  OfficeDocxBlock,
  OfficeDocxCreateRequest,
  OfficeDocxReadRequest,
  OfficeDocxReplaceTextRequest,
  OfficePdfReadRequest,
  OfficePdfTransformRequest,
  OfficePptxCreateRequest,
  OfficePptxReadRequest,
  OfficeTextPreview,
  OfficeXlsxReadRequest,
  OfficeXlsxValidateRequest,
  OfficeXlsxWriteRequest
} from '@shared/officeTools'
import AdmZip from 'adm-zip'
import {
  Document,
  HeadingLevel,
  Packer,
  PageBreak,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType
} from 'docx'
import officeParser from 'officeparser'
import { degrees, PDFDocument } from 'pdf-lib'
import pptxgen from 'pptxgenjs'
import * as XLSX from 'xlsx'

const execFileAsync = promisify(execFile)
const logger = loggerService.withContext('OfficeToolService')

const DEFAULT_PREVIEW_CHARS = 8000
const DEFAULT_XLSX_PREVIEW_ROWS = 30
const FORMULA_ERROR_VALUES = new Set(['#REF!', '#DIV/0!', '#VALUE!', '#N/A', '#NAME?', '#NUM!', '#NULL!'])

function assertAbsolutePath(filePath: string, fieldName = 'filePath'): string {
  const normalized = String(filePath || '').trim()
  if (!normalized) {
    throw new Error(`${fieldName} is required`)
  }
  if (!path.isAbsolute(normalized)) {
    throw new Error(`${fieldName} must be an absolute path`)
  }
  return normalized
}

async function ensureParentDirectory(filePath: string): Promise<void> {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true })
}

function getTempBaseDir(): string {
  return process.env.TEMP || process.env.TMP || process.env.TMPDIR || path.join(process.cwd(), '.tmp')
}

async function createOfficeTempDir(prefix: string): Promise<string> {
  const tempBaseDir = getTempBaseDir()
  await fs.promises.mkdir(tempBaseDir, { recursive: true })
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const suffix = `${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2)}`
    const tempDir = path.join(tempBaseDir, `${prefix}${suffix}`)
    try {
      await fs.promises.mkdir(tempDir)
      return tempDir
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error
      }
    }
  }
  throw new Error('Unable to create temporary office directory')
}

async function assertFileExists(filePath: string): Promise<void> {
  const stat = await fs.promises.stat(filePath).catch(() => null)
  if (!stat?.isFile()) {
    throw new Error(`File does not exist: ${filePath}`)
  }
}

function buildPreview(text: string, maxChars = DEFAULT_PREVIEW_CHARS): OfficeTextPreview {
  const normalized = String(text || '').replace(/\r\n/g, '\n')
  const limit = Math.max(1, Math.trunc(Number(maxChars) || DEFAULT_PREVIEW_CHARS))
  return {
    length: normalized.length,
    text: normalized.slice(0, limit),
    truncated: normalized.length > limit
  }
}

function xmlEscape(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function stripXmlTags(value: string): string {
  return String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function extractZipXmlText(zip: AdmZip, entryPathPattern: RegExp): Array<{ entryName: string; text: string }> {
  return zip
    .getEntries()
    .filter((entry) => entryPathPattern.test(entry.entryName))
    .map((entry) => {
      const xml = entry.getData().toString('utf8')
      const chunks: string[] = []
      for (const match of xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>|<w:t[^>]*>([\s\S]*?)<\/w:t>/g)) {
        const text = stripXmlTags(match[1] || match[2] || '')
        if (text) {
          chunks.push(text)
        }
      }
      const text = chunks.join(' ')
      return { entryName: entry.entryName, text }
    })
}

function markdownToDocxBlocks(markdown: string): OfficeDocxBlock[] {
  const blocks: OfficeDocxBlock[] = []
  const lines = String(markdown || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
  let tableRows: string[][] = []

  const flushTable = () => {
    if (tableRows.length > 0) {
      blocks.push({ type: 'table', rows: tableRows })
      tableRows = []
    }
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) {
      flushTable()
      continue
    }

    const heading = line.match(/^(#{1,6})\s+(.+)$/)
    if (heading) {
      flushTable()
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim() })
      continue
    }

    if (/^\|.+\|$/.test(line)) {
      const cells = line
        .slice(1, -1)
        .split('|')
        .map((cell) => cell.trim())
      if (!cells.every((cell) => /^:?-{3,}:?$/.test(cell))) {
        tableRows.push(cells)
      }
      continue
    }

    flushTable()
    blocks.push({ type: 'paragraph', text: line.replace(/^[-*]\s+/, '• ') })
  }

  flushTable()
  return blocks
}

function docxHeadingLevel(level?: number) {
  switch (Math.min(6, Math.max(1, Math.trunc(Number(level) || 1)))) {
    case 1:
      return HeadingLevel.HEADING_1
    case 2:
      return HeadingLevel.HEADING_2
    case 3:
      return HeadingLevel.HEADING_3
    case 4:
      return HeadingLevel.HEADING_4
    case 5:
      return HeadingLevel.HEADING_5
    default:
      return HeadingLevel.HEADING_6
  }
}

function toDocxChild(block: OfficeDocxBlock): Paragraph | Table {
  if (block.type === 'heading') {
    return new Paragraph({
      heading: docxHeadingLevel(block.level),
      children: [new TextRun(block.text)]
    })
  }
  if (block.type === 'table') {
    return new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: block.rows.map(
        (row) =>
          new TableRow({
            children: row.map(
              (cell) =>
                new TableCell({
                  children: [new Paragraph(String(cell || ''))]
                })
            )
          })
      )
    })
  }
  if (block.type === 'pageBreak') {
    return new Paragraph({ children: [new PageBreak()] })
  }
  if (block.quote) {
    return new Paragraph({ indent: { left: 567 }, children: [new TextRun({ text: block.text, italics: true })] })
  }
  return new Paragraph({ children: [new TextRun(block.text)] })
}

function normalizePagesInput(value: OfficePdfTransformRequest['pages'], totalPages: number): number[] {
  if (!value) {
    return Array.from({ length: totalPages }, (_item, index) => index)
  }

  const tokens = Array.isArray(value) ? value : String(value).split(',')
  const pages = new Set<number>()
  for (const token of tokens) {
    if (typeof token === 'number') {
      const index = Math.trunc(token) - 1
      if (index >= 0 && index < totalPages) pages.add(index)
      continue
    }

    const text = String(token || '').trim()
    const range = text.match(/^(\d+)\s*-\s*(\d+)$/)
    if (range) {
      const start = Math.max(1, Number(range[1]))
      const end = Math.min(totalPages, Number(range[2]))
      for (let page = start; page <= end; page += 1) {
        pages.add(page - 1)
      }
      continue
    }

    const page = Number(text)
    if (Number.isFinite(page)) {
      const index = Math.trunc(page) - 1
      if (index >= 0 && index < totalPages) pages.add(index)
    }
  }

  return Array.from(pages).sort((left, right) => left - right)
}

function getWorkbookCellDisplay(cell: XLSX.CellObject | undefined): unknown {
  if (!cell) return null
  if (cell.f) {
    return {
      formula: cell.f,
      value: cell.v ?? null
    }
  }
  return cell.v ?? null
}

type NormalizedPptxSlide = {
  backgroundColor?: string
  bullets: string[]
  notes?: string
  subtitle?: string
  title?: string
}

function coercePptxTextLines(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) =>
        typeof item === 'string'
          ? item
          : item && typeof item === 'object' && typeof (item as { text?: unknown }).text === 'string'
            ? String((item as { text: string }).text)
            : String(item ?? '')
      )
      .map((line) => line.trim())
      .filter(Boolean)
  }
  if (typeof value === 'string') {
    return value
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*[-*•]\s*/, '').trim())
      .filter(Boolean)
  }
  return []
}

function normalizePptxSlideInput(raw: unknown): NormalizedPptxSlide {
  const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const pickString = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const value = record[key]
      if (typeof value === 'string' && value.trim()) {
        return value.trim()
      }
    }
    return undefined
  }
  const bullets: string[] = []
  for (const key of ['bullets', 'content', 'points', 'body', 'text', 'items', 'lines', 'paragraphs']) {
    if (record[key] !== undefined && record[key] !== null) {
      bullets.push(...coercePptxTextLines(record[key]))
    }
  }
  return {
    backgroundColor: pickString('backgroundColor', 'background', 'bgColor'),
    bullets: Array.from(new Set(bullets)),
    notes: pickString('notes', 'note', 'speakerNotes'),
    subtitle: pickString('subtitle', 'subTitle', 'subheading', 'subHeading', 'description'),
    title: pickString('title', 'heading', 'header', 'name')
  }
}

function sanitizeSheetName(name: string, index: number): string {
  const fallback = `Sheet${index + 1}`
  const normalized = String(name || fallback)
    .replace(/[\\/?*[\]:]/g, ' ')
    .trim()
    .slice(0, 31)
  return normalized || fallback
}

async function findLibreOfficeExecutable(): Promise<string | null> {
  const candidates = [
    process.env.LIBREOFFICE_PATH,
    process.env.SOFFICE_PATH,
    'soffice',
    'libreoffice',
    'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
    'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe'
  ].filter(Boolean) as string[]

  for (const candidate of candidates) {
    try {
      if (path.isAbsolute(candidate)) {
        await fs.promises.access(candidate, fs.constants.X_OK)
        return candidate
      }
      await execFileAsync(process.platform === 'win32' ? 'where.exe' : 'which', [candidate], { timeout: 5000 })
      return candidate
    } catch {
      // Keep probing.
    }
  }

  return null
}

async function parseOfficeText(filePath: string): Promise<string> {
  return officeParser.parseOfficeAsync(filePath)
}

class OfficeToolService {
  docxRead = async (request: OfficeDocxReadRequest) => {
    const filePath = assertAbsolutePath(request.filePath)
    await assertFileExists(filePath)
    const [text, stat] = await Promise.all([parseOfficeText(filePath), fs.promises.stat(filePath)])
    const zip = new AdmZip(filePath)
    const coreProps = zip.getEntry('docProps/core.xml')?.getData().toString('utf8') || ''

    return {
      filePath,
      fileSize: stat.size,
      corePropertiesPreview: stripXmlTags(coreProps).slice(0, 1000),
      preview: buildPreview(text, request.maxChars)
    }
  }

  docxCreate = async (request: OfficeDocxCreateRequest) => {
    const outputPath = assertAbsolutePath(request.outputPath, 'outputPath')
    const blocks = request.blocks?.length
      ? request.blocks
      : request.markdown
        ? markdownToDocxBlocks(request.markdown)
        : (request.paragraphs || []).map((text) => ({ type: 'paragraph', text }) satisfies OfficeDocxBlock)
    if (!blocks.length && !request.title) {
      throw new Error('At least one title, markdown, paragraph, or block is required')
    }

    const children: Array<Paragraph | Table> = []
    if (request.title) {
      children.push(
        new Paragraph({
          heading: HeadingLevel.TITLE,
          children: [new TextRun(request.title)]
        })
      )
    }
    children.push(...blocks.map(toDocxChild))

    const document = new Document({
      creator: 'EasyIdea',
      title: request.title || path.basename(outputPath, path.extname(outputPath)),
      sections: [{ children }]
    })
    const buffer = await Packer.toBuffer(document)
    await ensureParentDirectory(outputPath)
    await fs.promises.writeFile(outputPath, buffer)

    return {
      success: true,
      outputPath,
      blockCount: blocks.length,
      fileSize: buffer.length
    }
  }

  docxReplaceText = async (request: OfficeDocxReplaceTextRequest) => {
    const inputPath = assertAbsolutePath(request.inputPath, 'inputPath')
    await assertFileExists(inputPath)
    const outputPath = assertAbsolutePath(
      request.outputPath || inputPath.replace(/\.docx$/i, '.replaced.docx'),
      'outputPath'
    )
    if (!request.replacements?.length) {
      throw new Error('replacements is required')
    }

    const zip = new AdmZip(inputPath)
    const counts: Record<string, number> = {}
    const editableEntryPattern = /^word\/(?:document|header\d*|footer\d*|footnotes|endnotes)\.xml$/i
    for (const entry of zip.getEntries()) {
      if (!editableEntryPattern.test(entry.entryName)) continue
      let xml = entry.getData().toString('utf8')
      for (const replacement of request.replacements) {
        const from = xmlEscape(replacement.find)
        const to = xmlEscape(replacement.replace)
        if (!from) continue
        const before = xml
        xml = xml.split(from).join(to)
        const delta = before === xml ? 0 : before.split(from).length - 1
        counts[replacement.find] = (counts[replacement.find] || 0) + delta
      }
      zip.updateFile(entry.entryName, Buffer.from(xml, 'utf8'))
    }

    await ensureParentDirectory(outputPath)
    zip.writeZip(outputPath)

    return {
      success: true,
      inputPath,
      outputPath,
      replacements: counts,
      totalReplacements: Object.values(counts).reduce((sum, value) => sum + value, 0)
    }
  }

  pdfRead = async (request: OfficePdfReadRequest) => {
    const filePath = assertAbsolutePath(request.filePath)
    await assertFileExists(filePath)
    const buffer = await fs.promises.readFile(filePath)
    const pdf = await PDFDocument.load(buffer, { ignoreEncryption: true })
    let text = ''
    try {
      text = await parseOfficeText(filePath)
    } catch (error) {
      logger.warn('PDF text extraction failed; returning metadata only', {
        filePath,
        error: error instanceof Error ? error.message : String(error)
      })
    }

    return {
      filePath,
      fileSize: buffer.length,
      pageCount: pdf.getPageCount(),
      metadata: {
        author: pdf.getAuthor() || '',
        creationDate: pdf.getCreationDate()?.toISOString() || '',
        creator: pdf.getCreator() || '',
        keywords: pdf.getKeywords() || '',
        modificationDate: pdf.getModificationDate()?.toISOString() || '',
        producer: pdf.getProducer() || '',
        subject: pdf.getSubject() || '',
        title: pdf.getTitle() || ''
      },
      preview: buildPreview(text, request.maxChars)
    }
  }

  pdfTransform = async (request: OfficePdfTransformRequest) => {
    const operation = String(request.operation || '').trim()
    if (!['extract', 'merge', 'rotate', 'split'].includes(operation)) {
      throw new Error('operation must be extract, merge, rotate, or split')
    }

    if (operation === 'merge') {
      const inputPaths = (request.inputPaths || []).map((item) => assertAbsolutePath(item, 'inputPaths'))
      if (!inputPaths.length) {
        throw new Error('inputPaths is required for merge')
      }
      const outputPath = assertAbsolutePath(
        request.outputPath || inputPaths[0].replace(/\.pdf$/i, '.merged.pdf'),
        'outputPath'
      )
      const merged = await PDFDocument.create()
      for (const inputPath of inputPaths) {
        await assertFileExists(inputPath)
        const source = await PDFDocument.load(await fs.promises.readFile(inputPath), { ignoreEncryption: true })
        const pages = await merged.copyPages(source, source.getPageIndices())
        pages.forEach((page) => merged.addPage(page))
      }
      const bytes = await merged.save()
      await ensureParentDirectory(outputPath)
      await fs.promises.writeFile(outputPath, bytes)
      return { success: true, operation, inputPaths, outputPath, pageCount: merged.getPageCount() }
    }

    const inputPath = assertAbsolutePath(request.inputPath || '', 'inputPath')
    await assertFileExists(inputPath)
    const source = await PDFDocument.load(await fs.promises.readFile(inputPath), { ignoreEncryption: true })
    const selectedPages = normalizePagesInput(request.pages, source.getPageCount())
    if (!selectedPages.length) {
      throw new Error('No valid pages selected')
    }

    if (operation === 'split') {
      const outputDirectory = assertAbsolutePath(request.outputDirectory || path.dirname(inputPath), 'outputDirectory')
      const prefix = String(request.outputPrefix || path.basename(inputPath, '.pdf')).replace(/[<>:"/\\|?*]+/g, '_')
      await fs.promises.mkdir(outputDirectory, { recursive: true })
      const outputPaths: string[] = []
      for (const pageIndex of selectedPages) {
        const document = await PDFDocument.create()
        const [page] = await document.copyPages(source, [pageIndex])
        document.addPage(page)
        const outputPath = path.join(outputDirectory, `${prefix}_page_${pageIndex + 1}.pdf`)
        await fs.promises.writeFile(outputPath, await document.save())
        outputPaths.push(outputPath)
      }
      return { success: true, operation, inputPath, outputPaths, pageCount: outputPaths.length }
    }

    const outputPath = assertAbsolutePath(
      request.outputPath || inputPath.replace(/\.pdf$/i, `.${operation}.pdf`),
      'outputPath'
    )
    const document = await PDFDocument.create()
    const pages = await document.copyPages(source, operation === 'rotate' ? source.getPageIndices() : selectedPages)
    pages.forEach((page, index) => {
      if (operation === 'rotate') {
        const originalIndex = index
        if (selectedPages.includes(originalIndex)) {
          page.setRotation(degrees(Number(request.rotationDegrees || 90)))
        }
      }
      document.addPage(page)
    })
    const bytes = await document.save()
    await ensureParentDirectory(outputPath)
    await fs.promises.writeFile(outputPath, bytes)
    return { success: true, operation, inputPath, outputPath, pageCount: document.getPageCount() }
  }

  pptxRead = async (request: OfficePptxReadRequest) => {
    const filePath = assertAbsolutePath(request.filePath)
    await assertFileExists(filePath)
    const [text, stat] = await Promise.all([parseOfficeText(filePath), fs.promises.stat(filePath)])
    const zip = new AdmZip(filePath)
    const slideTexts = extractZipXmlText(zip, /^ppt\/slides\/slide\d+\.xml$/i)
      .sort((left, right) => left.entryName.localeCompare(right.entryName, undefined, { numeric: true }))
      .map((entry, index) => ({
        pageNumber: index + 1,
        text: entry.text.slice(0, 2000)
      }))

    return {
      filePath,
      fileSize: stat.size,
      slideCount: slideTexts.length,
      slides: slideTexts,
      preview: buildPreview(text, request.maxChars)
    }
  }

  pptxCreate = async (request: OfficePptxCreateRequest) => {
    const outputPath = assertAbsolutePath(request.outputPath, 'outputPath')
    if (!request.slides?.length) {
      throw new Error('slides is required')
    }

    // 模型经常把内容放进 content/points/text 等别名字段；此前这些字段被静默丢弃，
    // 产出"14 页全空白但 success:true"的假成功。这里做别名归一 + 内容核算，
    // 全空时直接报错让模型自我纠正。
    const normalizedSlides = request.slides.map((raw) => normalizePptxSlideInput(raw))
    const contentSlideCount = normalizedSlides.filter(
      (slide) => slide.title || slide.subtitle || slide.bullets.length > 0
    ).length
    if (contentSlideCount === 0) {
      throw new Error(
        'All slides are empty after normalization. Each slide must provide text via: title (string), subtitle (string), bullets (string[] — aliases content/points/body/text/items are accepted), notes (string). Please re-send slides with real content.'
      )
    }

    const deck = new pptxgen()
    deck.layout = 'LAYOUT_WIDE'
    deck.author = request.author || 'EasyIdea'
    deck.subject = request.title || ''
    deck.title = request.title || path.basename(outputPath, path.extname(outputPath))
    for (const slideInput of normalizedSlides) {
      const slide = deck.addSlide()
      if (slideInput.backgroundColor) {
        slide.background = { color: slideInput.backgroundColor.replace(/^#/, '') }
      }
      if (slideInput.title) {
        slide.addText(slideInput.title, {
          bold: true,
          color: '1F2937',
          fontFace: 'Arial',
          fontSize: 30,
          h: 0.7,
          w: 12,
          x: 0.6,
          y: 0.4
        })
      }
      if (slideInput.subtitle) {
        slide.addText(slideInput.subtitle, {
          color: '4B5563',
          fontFace: 'Arial',
          fontSize: 16,
          h: 0.5,
          w: 12,
          x: 0.6,
          y: 1.15
        })
      }
      if (slideInput.bullets.length > 0) {
        slide.addText(slideInput.bullets.join('\n'), {
          bullet: { type: 'bullet' },
          color: '111827',
          fit: 'shrink',
          fontFace: 'Arial',
          fontSize: 18,
          h: 4.6,
          valign: 'middle',
          w: 11.6,
          x: 0.8,
          y: 1.75
        })
      }
      if (slideInput.notes) {
        slide.addNotes(slideInput.notes)
      }
    }

    await ensureParentDirectory(outputPath)
    await deck.writeFile({ fileName: outputPath })
    const stat = await fs.promises.stat(outputPath)
    const emptySlideCount = normalizedSlides.length - contentSlideCount
    return {
      success: true,
      outputPath,
      slideCount: normalizedSlides.length,
      contentSlideCount,
      emptySlideCount,
      fileSize: stat.size,
      ...(emptySlideCount > 0
        ? {
            warning: `${emptySlideCount} slide(s) have no visible text (only title/subtitle/bullets render). Verify with office_pptx_read and re-create if unintended.`
          }
        : {})
    }
  }

  xlsxRead = async (request: OfficeXlsxReadRequest) => {
    const filePath = assertAbsolutePath(request.filePath)
    await assertFileExists(filePath)
    const workbook = XLSX.readFile(filePath, { cellFormula: true, cellStyles: true })
    const maxRows = Math.max(1, Math.trunc(Number(request.maxRows) || DEFAULT_XLSX_PREVIEW_ROWS))
    const sheets = workbook.SheetNames.map((sheetName) => {
      const sheet = workbook.Sheets[sheetName]
      const range = sheet['!ref'] || ''
      const rows = XLSX.utils.sheet_to_json(sheet, { defval: null, header: 1, raw: false }).slice(0, maxRows)
      const formulaCells = Object.entries(sheet)
        .filter(([cellAddress, cell]) => !cellAddress.startsWith('!') && Boolean((cell as XLSX.CellObject).f))
        .slice(0, 50)
        .map(([cellAddress, cell]) => ({ cell: cellAddress, formula: (cell as XLSX.CellObject).f }))
      return {
        name: sheetName,
        range,
        rows,
        formulaCells
      }
    })

    return {
      filePath,
      sheetCount: workbook.SheetNames.length,
      sheets
    }
  }

  xlsxWrite = async (request: OfficeXlsxWriteRequest) => {
    const outputPath = assertAbsolutePath(request.outputPath, 'outputPath')
    if (!request.sheets?.length) {
      throw new Error('sheets is required')
    }

    const workbook = XLSX.utils.book_new()
    request.sheets.forEach((input, index) => {
      const sheetName = sanitizeSheetName(input.name, index)
      const data = input.data || []
      const sheet =
        Array.isArray(data) && Array.isArray(data[0])
          ? XLSX.utils.aoa_to_sheet(data as unknown[][])
          : XLSX.utils.json_to_sheet(data as Array<Record<string, unknown>>)
      for (const cellInput of input.cells || []) {
        const cellAddress = String(cellInput.cell || '').trim()
        if (!cellAddress) continue
        sheet[cellAddress] = cellInput.formula
          ? { f: cellInput.formula, t: 'n', v: typeof cellInput.value === 'number' ? cellInput.value : undefined }
          : {
              t: typeof cellInput.value === 'number' ? 'n' : typeof cellInput.value === 'boolean' ? 'b' : 's',
              v: cellInput.value ?? ''
            }
      }
      XLSX.utils.book_append_sheet(workbook, sheet, sheetName)
    })

    await ensureParentDirectory(outputPath)
    XLSX.writeFile(workbook, outputPath, { bookType: 'xlsx' })
    const stat = await fs.promises.stat(outputPath)
    return { success: true, outputPath, sheetCount: request.sheets.length, fileSize: stat.size }
  }

  xlsxValidate = async (request: OfficeXlsxValidateRequest) => {
    const filePath = assertAbsolutePath(request.filePath)
    await assertFileExists(filePath)
    const workbook = XLSX.readFile(filePath, { cellFormula: true })
    const formulaErrors: Array<{ cell: string; sheet: string; value: unknown }> = []
    const formulas: Array<{ cell: string; formula: string; sheet: string; value: unknown }> = []
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName]
      for (const [cellAddress, rawCell] of Object.entries(sheet)) {
        if (cellAddress.startsWith('!')) continue
        const cell = rawCell as XLSX.CellObject
        const display = getWorkbookCellDisplay(cell)
        const valueText = typeof cell.v === 'string' ? cell.v.trim().toUpperCase() : ''
        if (cell.t === 'e' || FORMULA_ERROR_VALUES.has(valueText)) {
          formulaErrors.push({ sheet: sheetName, cell: cellAddress, value: cell.v ?? cell.w ?? null })
        }
        if (cell.f) {
          formulas.push({ sheet: sheetName, cell: cellAddress, formula: cell.f, value: display })
        }
      }
    }

    const sofficePath = request.attemptRecalc ? await findLibreOfficeExecutable() : null
    let recalc: Record<string, unknown> = {
      attempted: false,
      available: Boolean(sofficePath)
    }
    if (request.attemptRecalc && sofficePath) {
      const tempDir = await createOfficeTempDir('easyidea-xlsx-recalc-')
      const tempPath = path.join(tempDir, path.basename(filePath))
      try {
        await fs.promises.copyFile(filePath, tempPath)
        const result = await execFileAsync(
          sofficePath,
          ['--headless', '--convert-to', 'xlsx', '--outdir', tempDir, tempPath],
          { timeout: 60_000 }
        )
        recalc = {
          attempted: true,
          available: true,
          stderr: result.stderr,
          stdout: result.stdout
        }
      } catch (error) {
        recalc = {
          attempted: true,
          available: true,
          error: error instanceof Error ? error.message : String(error)
        }
      } finally {
        await fs.promises.rm(tempDir, { force: true, recursive: true }).catch(() => undefined)
      }
    }

    return {
      filePath,
      ok: formulaErrors.length === 0,
      formulaErrorCount: formulaErrors.length,
      formulaErrors,
      formulas: formulas.slice(0, 100),
      formulaCount: formulas.length,
      recalcAvailable: Boolean(sofficePath),
      recalc
    }
  }
}

export const officeToolService = new OfficeToolService()
