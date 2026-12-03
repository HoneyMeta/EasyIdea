/**
 * Markdown → Word export (chat answers, documents), including the EasyIdea additions: $…$ and $…$
 * as Word equations, embedded images (data: URLs and local files), <sup>/<sub>, and a
 * Bibliography style after a references heading.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { loggerService } from '@logger'
import { t } from '@main/utils/locales'
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  type IRunOptions,
  Math as DocxMath,
  MathRun,
  Packer,
  Paragraph,
  type ParagraphChild,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType
} from 'docx'
import { dialog } from 'electron'
import MarkdownIt from 'markdown-it'

import { fileStorage } from './FileStorage'

const log = loggerService.withContext('ExportService')

type DocxBlock = Paragraph | Table
type InlineStyleState = {
  bold: number
  header: boolean
  italics: number
  subScript: number
  superScript: number
}
type MarkdownTokenLike = {
  attrs?: Array<[string, string]> | null
}
type SupportedImageType = 'bmp' | 'gif' | 'jpg' | 'png'

const BIBLIOGRAPHY_STYLE_ID = 'Bibliography'
const DEFAULT_IMAGE_SIZE = { height: 240, width: 420 }
const MAX_IMAGE_WIDTH = 520

function getTokenAttr(token: MarkdownTokenLike, name: string): string {
  const attrs = Array.isArray(token?.attrs) ? token.attrs : []
  const match = attrs.find((attr: [string, string]) => attr[0] === name)
  return match?.[1] || ''
}

function decodeHtmlEntities(value: string): string {
  const namedEntities: Record<string, string> = {
    amp: '&',
    apos: "'",
    gt: '>',
    lt: '<',
    quot: '"'
  }

  return String(value || '').replace(/&(#x[0-9a-f]+|#\d+|amp|apos|gt|lt|quot);/gi, (entity, body: string) => {
    const normalized = body.toLowerCase()
    if (normalized.startsWith('#x')) {
      const codePoint = Number.parseInt(normalized.slice(2), 16)
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : entity
    }
    if (normalized.startsWith('#')) {
      const codePoint = Number.parseInt(normalized.slice(1), 10)
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : entity
    }
    return namedEntities[normalized] || entity
  })
}

function getHtmlAttr(tag: string, name: string): string {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = String(tag || '').match(
    new RegExp(`\\b${escapedName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>]+))`, 'i')
  )
  return decodeHtmlEntities(match?.[1] || match?.[2] || match?.[3] || '')
}

const defaultMarkdownValidateLink = new MarkdownIt().validateLink

function isLocalFileLink(value: string): boolean {
  const normalized = decodeHtmlEntities(value).trim()
  return /^file:\/\//i.test(normalized) || /^[A-Za-z]:[\\/]/.test(normalized)
}

function validateMarkdownExportLink(value: string): boolean {
  const normalized = decodeHtmlEntities(value).trim()
  return isLocalFileLink(normalized) || defaultMarkdownValidateLink(normalized)
}

function isReferenceHeadingText(value: string): boolean {
  const normalized = String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[:：]$/, '')
    .toLowerCase()
  return ['参考文献', '引用文献', '参考资料', 'references', 'bibliography', 'works cited'].includes(normalized)
}

function createInlineStyle(state: InlineStyleState, overrides: Partial<IRunOptions> = {}): Partial<IRunOptions> {
  return {
    bold: state.header || state.bold > 0,
    italics: state.italics > 0,
    subScript: state.subScript > 0 && state.superScript === 0,
    superScript: state.superScript > 0,
    ...overrides
  }
}

function pushTextRuns(children: ParagraphChild[], text: string, style: Partial<IRunOptions>) {
  // One run per line, with line breaks between them (empty lines only produce the break).
  String(text || '')
    .split(/\r\n|\r|\n/)
    .forEach((line, index) => {
      if (index > 0) children.push(new TextRun({ break: 1 }))
      if (line) children.push(new TextRun({ ...style, text: line }))
    })
}

function findUnescapedDelimiter(value: string, delimiter: string, start: number): number {
  let index = start
  while (index < value.length) {
    const found = value.indexOf(delimiter, index)
    if (found < 0) return -1
    let backslashCount = 0
    for (let cursor = found - 1; cursor >= 0 && value[cursor] === '\\'; cursor -= 1) {
      backslashCount += 1
    }
    if (backslashCount % 2 === 0) return found
    index = found + delimiter.length
  }
  return -1
}

function createMathRun(value: string): DocxMath | null {
  const formula = String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!formula) return null
  return new DocxMath({ children: [new MathRun(formula)] })
}

function pushTextAndMathRuns(children: ParagraphChild[], text: string, state: InlineStyleState) {
  const baseStyle = createInlineStyle(state)
  let cursor = 0

  while (cursor < text.length) {
    const blockStart = text.indexOf('$$', cursor)
    const inlineStart = findUnescapedDelimiter(text, '$', cursor)
    const nextStart =
      blockStart >= 0 && (inlineStart < 0 || blockStart <= inlineStart) && blockStart === inlineStart
        ? blockStart
        : inlineStart

    if (nextStart < 0) {
      pushTextRuns(children, text.slice(cursor), baseStyle)
      return
    }

    if (nextStart > cursor) {
      pushTextRuns(children, text.slice(cursor, nextStart), baseStyle)
    }

    if (text.startsWith('$$', nextStart)) {
      const end = findUnescapedDelimiter(text, '$$', nextStart + 2)
      if (end < 0) {
        pushTextRuns(children, text.slice(nextStart), baseStyle)
        return
      }
      const math = createMathRun(text.slice(nextStart + 2, end))
      if (math) children.push(math)
      cursor = end + 2
      continue
    }

    const end = findUnescapedDelimiter(text, '$', nextStart + 1)
    if (end < 0 || end === nextStart + 1) {
      pushTextRuns(children, text[nextStart], baseStyle)
      cursor = nextStart + 1
      continue
    }
    const math = createMathRun(text.slice(nextStart + 1, end))
    if (math) children.push(math)
    cursor = end + 1
  }
}

function decodeFileUri(value: string): string | null {
  try {
    return fileURLToPath(value)
  } catch {
    const normalized = value.replace(/^file:\/\/\/?/i, '')
    return decodeURIComponent(normalized)
  }
}

function getImageTypeFromMime(mimeType: string): SupportedImageType | null {
  const normalized = mimeType.toLowerCase()
  if (normalized === 'image/png') return 'png'
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') return 'jpg'
  if (normalized === 'image/gif') return 'gif'
  if (normalized === 'image/bmp') return 'bmp'
  return null
}

function getImageTypeFromPath(filePath: string): SupportedImageType | null {
  const extension = path.extname(filePath).toLowerCase()
  if (extension === '.png') return 'png'
  if (extension === '.jpg' || extension === '.jpeg') return 'jpg'
  if (extension === '.gif') return 'gif'
  if (extension === '.bmp') return 'bmp'
  return null
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function normalizeImageSource(source: string): string {
  const trimmed = decodeHtmlEntities(source).trim()
  const angleWrapped = trimmed.match(/^<(.+)>$/)
  return angleWrapped?.[1] || trimmed
}

function readImageSource(source: string): { data: Buffer; type: SupportedImageType } | null {
  const normalizedSource = normalizeImageSource(source)
  const dataUrl = normalizedSource.match(/^data:(image\/[^;,]+);base64,([\s\S]+)$/i)
  if (dataUrl?.[1] && dataUrl[2]) {
    const type = getImageTypeFromMime(dataUrl[1])
    if (!type) return null
    return {
      data: Buffer.from(dataUrl[2], 'base64'),
      type
    }
  }

  const decodedFilePath = /^file:\/\//i.test(normalizedSource)
    ? decodeFileUri(normalizedSource)
    : safeDecodeURIComponent(normalizedSource)
  const filePath = decodedFilePath?.replace(/^\/([A-Za-z]:[\\/])/, '$1')
  if (!filePath || !path.isAbsolute(filePath) || !fs.existsSync(filePath)) return null

  const type = getImageTypeFromPath(filePath)
  if (!type) return null

  return {
    data: fs.readFileSync(filePath),
    type
  }
}

function readImageDimensions(data: Buffer, type: SupportedImageType): { height: number; width: number } | null {
  if (type === 'png' && data.length >= 24 && data.toString('ascii', 1, 4) === 'PNG') {
    return {
      height: data.readUInt32BE(20),
      width: data.readUInt32BE(16)
    }
  }

  if (type === 'gif' && data.length >= 10) {
    return {
      height: data.readUInt16LE(8),
      width: data.readUInt16LE(6)
    }
  }

  if (type === 'bmp' && data.length >= 26) {
    return {
      height: Math.abs(data.readInt32LE(22)),
      width: data.readInt32LE(18)
    }
  }

  if (type === 'jpg' && data.length > 4) {
    let offset = 2
    while (offset + 9 < data.length) {
      if (data[offset] !== 0xff) {
        offset += 1
        continue
      }
      const marker = data[offset + 1]
      const length = data.readUInt16BE(offset + 2)
      if (length < 2) return null
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        return {
          height: data.readUInt16BE(offset + 5),
          width: data.readUInt16BE(offset + 7)
        }
      }
      offset += length + 2
    }
  }

  return null
}

function fitImageSize(size: { height: number; width: number } | null): { height: number; width: number } {
  const width = size?.width && size.width > 0 ? size.width : DEFAULT_IMAGE_SIZE.width
  const height = size?.height && size.height > 0 ? size.height : DEFAULT_IMAGE_SIZE.height
  if (width <= MAX_IMAGE_WIDTH) return { height, width }

  const ratio = MAX_IMAGE_WIDTH / width
  return {
    height: Math.max(1, Math.round(height * ratio)),
    width: MAX_IMAGE_WIDTH
  }
}

function createImageRunFromSource(source: string, altText: string): ImageRun | null {
  const image = readImageSource(source)
  if (!image) return null
  const size = fitImageSize(readImageDimensions(image.data, image.type))

  return new ImageRun({
    altText: {
      description: altText || 'image',
      name: altText || 'image',
      title: altText || 'image'
    },
    data: image.data,
    transformation: size,
    type: image.type
  })
}

function pushTextMathAndImageRuns(children: ParagraphChild[], text: string, state: InlineStyleState) {
  const imagePattern = /!\[([^\]\n]*)\]\((<[^>\n]+>|[^)\n]+)\)/g
  let cursor = 0

  for (const match of text.matchAll(imagePattern)) {
    if (match.index > cursor) {
      pushTextAndMathRuns(children, text.slice(cursor, match.index), state)
    }

    const altText = match[1] || 'image'
    const imageRun = createImageRunFromSource(match[2], altText)
    children.push(imageRun || new TextRun({ text: altText ? `[${altText}]` : '[image]' }))
    cursor = match.index + match[0].length
  }

  if (cursor < text.length) {
    pushTextAndMathRuns(children, text.slice(cursor), state)
  }
}

// ---------------------------------------------------------------------------
// Block builders
// ---------------------------------------------------------------------------

const BLOCK_SPACING = { before: 120, after: 120 }
const NO_LINE = { style: BorderStyle.NONE }
const blackLine = (size: number) => ({ style: BorderStyle.SINGLE, size, color: '000000' })

function codeBlock(source: string): Paragraph {
  const frame = { style: BorderStyle.SINGLE, size: 1, color: 'DDDDDD' }
  return new Paragraph({
    children: source
      .split('\n')
      .map((line) => new TextRun({ text: `${line}\n`, font: 'Consolas', size: 20, break: 1 })),
    shading: { type: ShadingType.SOLID, color: 'F5F5F5' },
    spacing: BLOCK_SPACING,
    border: { top: frame, bottom: frame, left: frame, right: frame }
  })
}

function horizontalRule(): Paragraph {
  return new Paragraph({
    children: [new TextRun({ text: '─'.repeat(50), color: '999999' })],
    alignment: AlignmentType.CENTER
  })
}

function quoteBlock(children: ParagraphChild[]): Paragraph {
  return new Paragraph({
    children,
    indent: { left: 720 },
    border: { left: { style: BorderStyle.SINGLE, size: 3, color: 'CCCCCC' } },
    spacing: BLOCK_SPACING
  })
}

/** Table cells are centred; header cells get the rule under the header row. */
function tableCell(children: ParagraphChild[], inHeader: boolean): TableCell {
  return new TableCell({
    children: [new Paragraph({ children, alignment: AlignmentType.CENTER })],
    verticalAlign: VerticalAlign.CENTER,
    borders: { top: NO_LINE, bottom: inHeader ? blackLine(0.5) : NO_LINE, left: NO_LINE, right: NO_LINE }
  })
}

/** Academic three-line table: rules above and below, the third under the header row (see tableCell). */
function threeLineTable(rows: TableRow[]): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows,
    borders: {
      top: blackLine(1),
      bottom: blackLine(1),
      left: NO_LINE,
      right: NO_LINE,
      insideHorizontal: NO_LINE,
      insideVertical: NO_LINE
    }
  })
}

const linkedText = (text: string, url: string) =>
  new ExternalHyperlink({
    link: url,
    children: [new TextRun({ text, style: 'Hyperlink', color: '0000FF', underline: { type: 'single' } })]
  })

const imageOrPlaceholder = (source: string, alt: string) =>
  createImageRunFromSource(source, alt) || new TextRun({ text: alt ? `[${alt}]` : '[image]' })

// ---------------------------------------------------------------------------
// Inline content
// ---------------------------------------------------------------------------

type MdToken = ReturnType<MarkdownIt['parse']>[number]

/** Apply the inline HTML EasyIdea writes (<sup>, <sub>, <br>, <img>); text between tags is kept. */
function applyInlineHtml(runs: ParagraphChild[], html: string, state: InlineStyleState) {
  for (const piece of String(html || '').match(/<[^>]+>|[^<]+/g) || []) {
    if (!piece.startsWith('<')) {
      pushTextMathAndImageRuns(runs, decodeHtmlEntities(piece), state)
      continue
    }
    const selfClosing = /\/\s*>$/.test(piece)
    if (/^<\s*\/\s*sup\s*>$/i.test(piece)) state.superScript = Math.max(0, state.superScript - 1)
    else if (/^<\s*sup(?:\s|>|\/)/i.test(piece) && !selfClosing) state.superScript += 1
    else if (/^<\s*\/\s*sub\s*>$/i.test(piece)) state.subScript = Math.max(0, state.subScript - 1)
    else if (/^<\s*sub(?:\s|>|\/)/i.test(piece) && !selfClosing) state.subScript += 1
    else if (/^<\s*br(?:\s|>|\/)/i.test(piece)) runs.push(new TextRun({ break: 1 }))
    else if (/^<\s*img(?:\s|>|\/)/i.test(piece)) {
      const alt = getHtmlAttr(piece, 'alt') || getHtmlAttr(piece, 'title') || 'image'
      runs.push(imageOrPlaceholder(getHtmlAttr(piece, 'src'), alt))
    }
  }
}

/** Runs for an inline token list. `asHeader` makes everything bold (headings, header cells, first column). */
function inlineRuns(tokens: MdToken[], asHeader: boolean): ParagraphChild[] {
  const runs: ParagraphChild[] = []
  const state: InlineStyleState = { bold: 0, header: asHeader, italics: 0, subScript: 0, superScript: 0 }
  const lower = (count: number) => Math.max(0, count - 1)

  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at]
    switch (token.type) {
      case 'link_open': {
        // Everything up to the matching link_close is the link text (images count by their alt).
        const href = getTokenAttr(token, 'href')
        let text = ''
        for (let depth = 1; at + 1 < tokens.length; ) {
          const inner = tokens[++at]
          if (inner.type === 'link_open') depth++
          if (inner.type === 'link_close' && --depth === 0) break
          text += inner.content || inner.attrs?.find?.((attr) => attr[0] === 'alt')?.[1] || ''
        }
        runs.push(href ? linkedText(text || href, href) : new TextRun({ text }))
        break
      }
      case 'strong_open':
        state.bold++
        break
      case 'strong_close':
        state.bold = lower(state.bold)
        break
      case 'em_open':
        state.italics++
        break
      case 'em_close':
        state.italics = lower(state.italics)
        break
      case 'text':
        pushTextMathAndImageRuns(runs, token.content, state)
        break
      case 'code_inline':
        pushTextRuns(runs, token.content, createInlineStyle(state, { font: 'Consolas', size: 20 }))
        break
      case 'html_inline':
        applyInlineHtml(runs, token.content, state)
        break
      case 'softbreak':
      case 'hardbreak':
        runs.push(new TextRun({ break: 1 }))
        break
      case 'image':
        runs.push(
          imageOrPlaceholder(getTokenAttr(token, 'src'), token.content || getTokenAttr(token, 'alt') || 'image')
        )
        break
    }
  }
  return runs
}

// ---------------------------------------------------------------------------
// Document
// ---------------------------------------------------------------------------

/**
 * Walks markdown-it's block tokens. Headings, paragraphs and list items take their inline token
 * from a fixed offset and skip past it; a heading named like "References" switches the following
 * paragraphs and list items to the hanging-indent Bibliography style.
 */
class MarkdownToDocx {
  private readonly blocks: DocxBlock[] = []
  private bulletDepth = 0
  private bibliography = false
  private rows: TableRow[] = []
  private cells: TableCell[] = []
  private headerRow = false

  constructor(private readonly md: MarkdownIt) {}

  private paragraph(children: ParagraphChild[]): Paragraph {
    return new Paragraph({
      children,
      spacing: BLOCK_SPACING,
      style: this.bibliography ? BIBLIOGRAPHY_STYLE_ID : undefined
    })
  }

  /** Handle one token; returns how many tokens it consumed. */
  private take(tokens: MdToken[], at: number): number {
    const token = tokens[at]
    const inlineAt = (offset: number) => tokens[at + offset]?.children || []

    switch (token.type) {
      case 'heading_open': {
        const inline = inlineAt(1)
        this.bibliography = isReferenceHeadingText(inline.map((child) => child.content || '').join(''))
        const level = Number.parseInt(token.tag.slice(1)) as 1 | 2 | 3 | 4 | 5 | 6
        this.blocks.push(
          new Paragraph({
            children: inlineRuns(inline, true),
            heading: HeadingLevel[`HEADING_${level}`],
            spacing: { before: 240, after: 120 }
          })
        )
        return 3
      }
      case 'paragraph_open':
        this.blocks.push(this.paragraph(inlineRuns(inlineAt(1), false)))
        return 3
      case 'bullet_list_open':
        this.bulletDepth++
        return 1
      case 'bullet_list_close':
        this.bulletDepth--
        return 1
      case 'list_item_open':
        this.blocks.push(
          new Paragraph({
            children: [
              new TextRun({ text: '•', bold: true }),
              new TextRun({ text: '\t' }),
              ...inlineRuns(inlineAt(2), false)
            ],
            indent: { left: this.bulletDepth * 720 },
            style: this.bibliography ? BIBLIOGRAPHY_STYLE_ID : undefined
          })
        )
        return 4
      case 'fence':
        this.blocks.push(codeBlock(token.content))
        return 1
      case 'html_block':
        this.blocks.push(this.paragraph(inlineRuns(this.md.parseInline(token.content, {})[0]?.children || [], false)))
        return 1
      case 'hr':
        this.blocks.push(horizontalRule())
        return 1
      case 'blockquote_open': {
        const inner = tokens[at + 2]
        this.blocks.push(
          quoteBlock(inlineRuns(inner.children || ([{ content: inner.content, type: 'text' }] as MdToken[]), false))
        )
        return 4
      }
      case 'table_open':
        this.rows = []
        return 1
      case 'thead_open':
        this.headerRow = true
        return 1
      case 'tbody_open':
        this.headerRow = false
        return 1
      case 'tr_open':
        this.cells = []
        return 1
      case 'tr_close':
        this.rows.push(new TableRow({ children: this.cells, tableHeader: this.headerRow }))
        return 1
      case 'th_open':
      case 'td_open': {
        // The first column is bold like the header row.
        const bold = this.headerRow || this.cells.length === 0
        const content = tokens[at + 1]
        const children = content.children
          ? inlineRuns(content.children, bold)
          : [new TextRun({ text: content.content || '', bold })]
        this.cells.push(tableCell(children, this.headerRow))
        return 3
      }
      case 'table_close':
        this.blocks.push(threeLineTable(this.rows))
        this.rows = []
        this.cells = []
        this.headerRow = false
        return 1
      default:
        return 1
    }
  }

  convert(markdown: string): DocxBlock[] {
    const tokens = this.md.parse(markdown, {})
    for (let at = 0; at < tokens.length; ) at += this.take(tokens, at)
    return this.blocks
  }
}

/** Body text 12 pt Arial; bibliography entries 10.5 pt with a hanging indent. */
const DOCUMENT_STYLES = {
  paragraphStyles: [
    { id: 'Normal', name: 'Normal', run: { size: 24, font: 'Arial' } },
    {
      id: BIBLIOGRAPHY_STYLE_ID,
      name: 'Bibliography',
      basedOn: 'Normal',
      quickFormat: true,
      paragraph: { indent: { left: 480, hanging: 480 }, spacing: { before: 0, after: 80 } },
      run: { size: 21, font: 'Arial' }
    }
  ]
}

function exportMarkdownParser(): MarkdownIt {
  const md = new MarkdownIt({ html: true, linkify: true, typographer: false })
  // Local file links (file://, C:\...) are allowed so exported documents can point at project files.
  md.validateLink = validateMarkdownExportLink
  return md
}

/** The Word blocks for a markdown document (exported for tests). */
export function markdownToDocxBlocks(markdown: string, md: MarkdownIt = exportMarkdownParser()): DocxBlock[] {
  return new MarkdownToDocx(md).convert(markdown)
}

/** Markdown → Word (.docx), saved where the user picks. */
export class ExportService {
  private readonly md = exportMarkdownParser()

  /** Resolves with the saved path, or null when the dialog is cancelled. */
  public exportToWord = async (
    event: Electron.IpcMainInvokeEvent,
    markdown: string,
    fileName: string,
    outputPath?: string
  ): Promise<string | null> => {
    try {
      const document = new Document({
        styles: DOCUMENT_STYLES,
        sections: [{ properties: {}, children: markdownToDocxBlocks(markdown, this.md) }]
      })
      const bytes = await Packer.toBuffer(document)

      const target = dialog.showSaveDialogSync({
        title: t('dialog.save_file'),
        filters: [{ name: t('dialog.word_document'), extensions: ['docx'] }],
        defaultPath: outputPath || fileName
      })
      if (!target) return null

      await fileStorage.writeFile(event, target, bytes)
      log.debug('Document exported successfully')
      return target
    } catch (error) {
      log.error('Export to Word failed:', error as Error)
      throw error
    }
  }
}
