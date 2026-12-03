import pako from 'pako'

export interface DiagramOperation {
  operation: 'update' | 'add' | 'delete'
  cell_id: string
  new_xml?: string
}

export interface OperationError {
  type: 'update' | 'add' | 'delete'
  cellId: string
  message: string
}

export interface ApplyOperationsResult {
  result: string
  errors: OperationError[]
}

export interface DiagramValidationResult {
  valid: boolean
  error: string | null
  fixed: string | null
  fixes: string[]
}

interface ParsedTag {
  tagName: string
  isClosing: boolean
  isSelfClosing: boolean
}

const ROOT_CELLS = '<mxCell id="0"/><mxCell id="1" parent="0"/>'
const MIN_REAL_DIAGRAM_LENGTH = 300
const MAX_XML_SIZE = 1_000_000
const MAX_DROP_ITERATIONS = 10
const STRUCTURAL_ATTRS = ['edge', 'parent', 'source', 'target', 'vertex', 'connectable'] as const
const VALID_ENTITIES = new Set(['lt', 'gt', 'amp', 'quot', 'apos'])

export const EMPTY_DRAWIO_XML = `<mxfile><diagram name="Page-1" id="page-1"><mxGraphModel><root>${ROOT_CELLS}</root></mxGraphModel></diagram></mxfile>`

export function isRealDiagram(xml: string | undefined | null): boolean {
  return !!xml && ensureMxFile(xml).length > MIN_REAL_DIAGRAM_LENGTH
}

export function isMxCellXmlComplete(xml: string | undefined | null): boolean {
  const trimmed = xml?.trim() || ''
  if (!trimmed) return false

  const lastSelfClose = trimmed.lastIndexOf('/>')
  const lastMxCellClose = trimmed.lastIndexOf('</mxCell>')
  const lastValidEnd = Math.max(lastSelfClose, lastMxCellClose)
  if (lastValidEnd === -1) return false

  const endOffset = lastMxCellClose > lastSelfClose ? 9 : 2
  const suffix = trimmed.slice(lastValidEnd + endOffset)
  return /^(\s*<\/[^>]+>)*\s*$/.test(suffix)
}

function extractMxCellBlocks(xml: string): string[] {
  const blocks: string[] = []
  let cursor = 0

  while (cursor < xml.length) {
    const start = xml.indexOf('<mxCell', cursor)
    if (start === -1) break

    const tagEnd = xml.indexOf('>', start)
    if (tagEnd === -1) break

    const openingTag = xml.slice(start, tagEnd + 1)
    if (openingTag.endsWith('/>')) {
      blocks.push(openingTag)
      cursor = tagEnd + 1
      continue
    }

    const closingTag = '</mxCell>'
    const closeIndex = xml.indexOf(closingTag, tagEnd + 1)
    if (closeIndex === -1) break

    blocks.push(xml.slice(start, closeIndex + closingTag.length))
    cursor = closeIndex + closingTag.length
  }

  return blocks
}

function rebuildClosedMxfileWithTrailingCells(xml: string): string | null {
  const trimmed = xml.trim()
  if (!trimmed.includes('<mxfile')) return null

  const firstMxfileClose = trimmed.indexOf('</mxfile>')
  if (firstMxfileClose === -1) return null

  const trailing = trimmed.slice(firstMxfileClose + '</mxfile>'.length).trim()
  const closingCount = (trimmed.match(/<\/mxfile>/gi) || []).length
  const needsRecovery = trailing.length > 0 || closingCount > 1
  if (!needsRecovery) return null

  const mxfileOpen = trimmed.match(/<mxfile\b[^>]*>/i)?.[0] || '<mxfile>'
  const diagramOpen = trimmed.match(/<diagram\b[^>]*>/i)?.[0] || '<diagram name="Page-1" id="page-1">'
  const graphOpen = trimmed.match(/<mxGraphModel\b[^>]*>/i)?.[0] || '<mxGraphModel>'
  const cells = extractMxCellBlocks(trimmed)

  const contentCells = cells.filter(
    (cell) => !/<mxCell[^>]*\bid=["']0["'][^>]*\/?>/i.test(cell) && !/<mxCell[^>]*\bid=["']1["'][^>]*\/?>/i.test(cell)
  )

  if (contentCells.length === 0) {
    return null
  }

  return `${mxfileOpen}${diagramOpen}${graphOpen}<root>${ROOT_CELLS}${contentCells.join('')}</root></mxGraphModel></diagram></mxfile>`
}

export function wrapWithMxFile(xml: string): string {
  if (!xml || !xml.trim()) {
    return EMPTY_DRAWIO_XML
  }

  if (xml.includes('<mxfile')) {
    return rebuildClosedMxfileWithTrailingCells(xml) || xml
  }

  if (xml.includes('<mxGraphModel')) {
    return `<mxfile><diagram name="Page-1" id="page-1">${xml}</diagram></mxfile>`
  }

  let content = xml.trim()
  if (content.startsWith('<root')) {
    content = content
      .replace(/^<root[^>]*>/, '')
      .replace(/<\/root>$/, '')
      .trim()
  }

  const lastSelfClose = content.lastIndexOf('/>')
  const lastMxCellClose = content.lastIndexOf('</mxCell>')
  const lastValidEnd = Math.max(lastSelfClose, lastMxCellClose)
  if (lastValidEnd !== -1) {
    const endOffset = lastMxCellClose > lastSelfClose ? 9 : 2
    const suffix = content.slice(lastValidEnd + endOffset)
    if (/^(\s*<\/[^>]+>)*\s*$/.test(suffix)) {
      content = content.slice(0, lastValidEnd + endOffset)
    }
  }

  content = content
    .replace(/<mxCell[^>]*\bid=["']0["'][^>]*(?:\/>|><\/mxCell>)/g, '')
    .replace(/<mxCell[^>]*\bid=["']1["'][^>]*(?:\/>|><\/mxCell>)/g, '')
    .trim()

  return `<mxfile><diagram name="Page-1" id="page-1"><mxGraphModel><root>${ROOT_CELLS}${content}</root></mxGraphModel></diagram></mxfile>`
}

export function ensureMxFile(xml: string | undefined | null): string {
  return wrapWithMxFile((xml || '').trim())
}

function parseXmlTags(xml: string): ParsedTag[] {
  const tags: ParsedTag[] = []
  const tagPattern = /<(\/?)([a-zA-Z][a-zA-Z0-9:_-]*)[^>]*?(\/?)>/g

  for (const match of xml.matchAll(tagPattern)) {
    const rawTag = match[0]
    tags.push({
      tagName: match[2],
      isClosing: match[1] === '/',
      isSelfClosing: match[3] === '/' || rawTag.endsWith('/>')
    })
  }

  return tags
}

function checkDuplicateAttributes(xml: string): string | null {
  for (const tagMatch of xml.matchAll(/<mxCell\b[^>]*>/gi)) {
    const tag = tagMatch[0]
    for (const attr of STRUCTURAL_ATTRS) {
      const matches = tag.match(new RegExp(`\\s${attr}\\s*=\\s*["'][^"']*["']`, 'gi'))
      if ((matches?.length || 0) > 1) {
        return `Invalid XML: duplicate "${attr}" attribute found on mxCell`
      }
    }
  }
  return null
}

function checkDuplicateIds(xml: string): string | null {
  const seen = new Set<string>()
  for (const match of xml.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)) {
    const id = match[1]?.trim()
    if (!id) continue
    if (seen.has(id)) {
      return `Invalid XML: duplicate id "${id}" found`
    }
    seen.add(id)
  }
  return null
}

function checkTagMismatches(xml: string): string | null {
  const stack: string[] = []

  for (const tag of parseXmlTags(xml)) {
    if (tag.isSelfClosing) continue
    if (tag.isClosing) {
      const expected = stack.pop()
      if (expected !== tag.tagName) {
        return `Invalid XML: mismatched closing tag </${tag.tagName}>`
      }
      continue
    }
    stack.push(tag.tagName)
  }

  return stack.length > 0 ? `Invalid XML: unclosed tag <${stack[stack.length - 1]}>` : null
}

function checkCharacterReferences(xml: string): string | null {
  for (const match of xml.matchAll(/&#x([^;]*);/gi)) {
    const hex = match[1]
    if (!hex || !/^[0-9a-f]+$/i.test(hex)) {
      return `Invalid XML: malformed hexadecimal character reference "${match[0]}"`
    }
  }

  for (const match of xml.matchAll(/&#([^x][^;]*);/gi)) {
    const decimal = match[1]
    if (!decimal || !/^[0-9]+$/.test(decimal)) {
      return `Invalid XML: malformed decimal character reference "${match[0]}"`
    }
  }

  return null
}

function checkEntityReferences(xml: string): string | null {
  for (const match of xml.matchAll(/&([a-zA-Z]+);/g)) {
    if (!VALID_ENTITIES.has(match[1])) {
      return `Invalid XML: unsupported entity "&${match[1]};"`
    }
  }
  return null
}

function checkNestedMxCells(xml: string): string | null {
  const stack: string[] = []

  for (const match of xml.matchAll(/<\/?mxCell\b[^>]*\/?>/gi)) {
    const tag = match[0]
    const isClosing = tag.startsWith('</')
    const isSelfClosing = tag.endsWith('/>')

    if (isSelfClosing) continue

    if (isClosing) {
      stack.pop()
      continue
    }

    if (stack.length > 0) {
      return 'Invalid XML: nested mxCell tags detected'
    }
    stack.push('mxCell')
  }

  return null
}

function decodeSvgData(data: string): string {
  if (!data.startsWith('data:')) return data
  const payload = data.slice(data.indexOf(',') + 1)
  if (data.includes(';base64,')) {
    // Remove whitespace/newlines that can cause atob to fail,
    // then fix padding if missing
    let cleaned = payload.replace(/\s/g, '')
    const remainder = cleaned.length % 4
    if (remainder === 2) cleaned += '=='
    else if (remainder === 3) cleaned += '='
    const binaryString = atob(cleaned)
    // Decode as UTF-8 to properly handle non-ASCII characters (e.g. Chinese text)
    const bytes = new Uint8Array(binaryString.length)
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i)
    }
    return new TextDecoder('utf-8').decode(bytes)
  }
  return decodeURIComponent(payload)
}

function decodeHtmlEntities(value: string): string {
  const textarea = document.createElement('textarea')
  textarea.innerHTML = value
  return textarea.value
}

export function extractSvgFromExport(data: string): string {
  const svgString = decodeSvgData(data).trim()
  const parser = new DOMParser()
  const svgDoc = parser.parseFromString(svgString, 'image/svg+xml')
  const svgElement = svgDoc.querySelector('svg')
  if (!svgElement) {
    throw new Error('未找到 SVG 内容')
  }
  return svgString
}

export function extractDiagramXML(xmlSvgString: string): string {
  const svgString = decodeSvgData(xmlSvgString)
  const parser = new DOMParser()
  const svgDoc = parser.parseFromString(svgString, 'image/svg+xml')
  const svgElement = svgDoc.querySelector('svg')

  if (!svgElement) {
    throw new Error('\u672A\u627E\u5230 SVG \u6839\u8282\u70B9')
  }

  const encodedContent = svgElement.getAttribute('content')
  if (!encodedContent) {
    throw new Error('SVG \u7F3A\u5C11 content \u5C5E\u6027')
  }

  const xmlContent = decodeHtmlEntities(encodedContent)
  const xmlDoc = parser.parseFromString(xmlContent, 'text/xml')
  const diagramElement = xmlDoc.querySelector('diagram')

  if (!diagramElement?.textContent) {
    return xmlContent
  }

  const base64EncodedData = diagramElement.textContent.trim()
  if (!base64EncodedData) {
    return xmlContent
  }

  // If diagram content looks like raw XML (uncompressed format), return as-is
  if (base64EncodedData.startsWith('<')) {
    return xmlContent
  }

  return decompressDrawioDiagramText(base64EncodedData) ?? xmlContent
}

/**
 * 解压 drawio <diagram> 节点内的压缩文本（base64 + raw deflate + URI 编码）。
 * 内容已是 XML 或解压失败时返回 null。
 */
export function decompressDrawioDiagramText(text: string): string | null {
  let cleaned = (text || '').replace(/\s/g, '')
  if (!cleaned || cleaned.startsWith('<')) {
    return null
  }

  try {
    // Fix padding if missing
    const remainder = cleaned.length % 4
    if (remainder === 2) cleaned += '=='
    else if (remainder === 3) cleaned += '='

    const binaryString = atob(cleaned)
    const bytes = new Uint8Array(binaryString.length)
    for (let index = 0; index < binaryString.length; index++) {
      bytes[index] = binaryString.charCodeAt(index)
    }

    const decompressedData = pako.inflate(bytes, { windowBits: -15 })
    const decodedString = new TextDecoder('utf-8').decode(decompressedData)
    return decodeURIComponent(decodedString)
  } catch {
    return null
  }
}

export function validateMxCellStructure(xml: string): string | null {
  if (!xml.trim()) {
    return 'Invalid XML: XML content is empty'
  }

  if (xml.length > MAX_XML_SIZE) {
    // 体积上限是为了防护结构解析，但混合画布内嵌的图片 data URI（image=data:...）
    // 单张就可达数百 KB：必须剔除图片负载后再量结构体积，否则含插画的合法画布
    // 会被误判超大而拒绝加载，进而导致画布被空内容顶替。
    const structuralLength = xml.replace(/data:[^"';]+/g, 'data:').length
    if (structuralLength > MAX_XML_SIZE) {
      return 'Invalid XML: XML payload is unexpectedly large'
    }
  }

  const normalizedXml = ensureMxFile(xml)
  const parser = new DOMParser()
  const doc = parser.parseFromString(normalizedXml, 'text/xml')
  const parseError = doc.querySelector('parsererror')
  if (parseError) {
    return 'Invalid XML: syntax error detected. Escape special characters like <, >, &, and quotes inside attribute values.'
  }

  for (const cell of Array.from(doc.querySelectorAll('mxCell'))) {
    if (cell.parentElement?.tagName === 'mxCell') {
      const cellId = cell.getAttribute('id') || 'unknown'
      return `Invalid XML: nested mxCell detected for id "${cellId}"`
    }
  }

  return (
    checkDuplicateAttributes(normalizedXml) ||
    checkDuplicateIds(normalizedXml) ||
    checkTagMismatches(normalizedXml) ||
    checkCharacterReferences(normalizedXml) ||
    checkEntityReferences(normalizedXml) ||
    checkNestedMxCells(normalizedXml)
  )
}

export function autoFixXml(xml: string): { fixed: string; fixes: string[] } {
  let fixed = xml.trim()
  const fixes: string[] = []

  if (/=\\"/.test(fixed)) {
    fixed = fixed.replace(/\\"/g, '"').replace(/\\n/g, '\n')
    fixes.push('Fixed JSON-escaped XML')
  }

  if (/^\s*<!\[CDATA\[/.test(fixed)) {
    fixed = fixed.replace(/^\s*<!\[CDATA\[/, '').replace(/\]\]>\s*$/, '')
    fixes.push('Removed CDATA wrapper')
  }

  const hasCompleteDrawioWrapper = /<\/mxGraphModel>\s*<\/diagram>\s*<\/mxfile>\s*$/i.test(fixed)
  if (!hasCompleteDrawioWrapper) {
    const lastSelfClose = fixed.lastIndexOf('/>')
    const lastMxCellClose = fixed.lastIndexOf('</mxCell>')
    const lastValidEnd = Math.max(lastSelfClose, lastMxCellClose)
    if (lastValidEnd !== -1) {
      const endOffset = lastMxCellClose > lastSelfClose ? 9 : 2
      const suffix = fixed.slice(lastValidEnd + endOffset)
      if (/^(\s*<\/[^>]+>)+\s*$/.test(suffix)) {
        fixed = fixed.slice(0, lastValidEnd + endOffset)
        fixes.push('Stripped trailing wrapper tags')
      }
    }
  }

  const xmlStart = fixed.search(/<(\?xml|mxfile|mxGraphModel|root|mxCell)/i)
  if (xmlStart > 0) {
    fixed = fixed.slice(xmlStart)
    fixes.push('Removed text before XML root')
  }

  let removedDuplicateAttrs = false
  fixed = fixed.replace(/<mxCell\b[^>]*>/gi, (tag) => {
    let nextTag = tag
    for (const attr of STRUCTURAL_ATTRS) {
      const regex = new RegExp(`\\s${attr}\\s*=\\s*["'][^"']*["']`, 'gi')
      const matches = tag.match(regex)
      if ((matches?.length || 0) > 1) {
        let kept = false
        nextTag = nextTag.replace(regex, (match) => {
          if (!kept) {
            kept = true
            return match
          }
          removedDuplicateAttrs = true
          return ''
        })
      }
    }
    return nextTag
  })
  if (removedDuplicateAttrs) {
    fixes.push('Removed duplicate structural attributes')
  }

  const doubleEscapedEntities: Array<[RegExp, string]> = [
    [/&ampquot;/g, '&quot;'],
    [/&amplt;/g, '&lt;'],
    [/&ampgt;/g, '&gt;'],
    [/&ampapos;/g, '&apos;'],
    [/&ampamp;/g, '&amp;']
  ]
  for (const [pattern, replacement] of doubleEscapedEntities) {
    if (pattern.test(fixed)) {
      fixed = fixed.replace(pattern, replacement)
    }
  }

  const unescapedAmpersandPattern = /&(?!(?:lt|gt|amp|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);)/g
  if (unescapedAmpersandPattern.test(fixed)) {
    fixed = fixed.replace(unescapedAmpersandPattern, '&amp;')
    fixes.push('Escaped unescaped ampersands')
  }

  const malformedQuotePattern = /(\s[a-zA-Z][a-zA-Z0-9_:-]*)=&quot;([^&]*?)&quot;/g
  if (malformedQuotePattern.test(fixed)) {
    fixed = fixed.replace(malformedQuotePattern, '$1="$2"')
    fixes.push('Fixed malformed attribute quotes')
  }

  const missingSpacePattern = /("[^"]*")([a-zA-Z][a-zA-Z0-9_:-]*=)/g
  if (missingSpacePattern.test(fixed)) {
    fixed = fixed.replace(missingSpacePattern, '$1 $2')
    fixes.push('Added missing space between attributes')
  }

  let escapedAngleBrackets = false
  fixed = fixed.replace(/=\s*"([^"]*)"/g, (_match, value: string) => {
    const escapedValue = value.replace(/</g, '&lt;').replace(/>/g, '&gt;')
    if (escapedValue !== value) {
      escapedAngleBrackets = true
    }
    return `="${escapedValue}"`
  })
  if (escapedAngleBrackets) {
    fixes.push('Escaped angle brackets in attribute values')
  }

  const seenIds = new Map<string, number>()
  let renamedDuplicateIds = false
  fixed = fixed.replace(/\bid\s*=\s*["']([^"']*)["']/gi, (_match, id: string) => {
    const normalizedId = id.trim()
    if (!normalizedId) {
      const nextId = `cell_${Date.now().toString(36)}_${seenIds.size + 1}`
      fixes.push('Generated missing cell id')
      return `id="${nextId}"`
    }

    const nextCount = (seenIds.get(normalizedId) || 0) + 1
    seenIds.set(normalizedId, nextCount)
    if (nextCount === 1) {
      return `id="${normalizedId}"`
    }

    renamedDuplicateIds = true
    return `id="${normalizedId}_dup${nextCount - 1}"`
  })
  if (renamedDuplicateIds) {
    fixes.push('Renamed duplicate cell ids')
  }

  const tagMatches = [...fixed.matchAll(/<\/[a-zA-Z][a-zA-Z0-9:_-]*>|\/>/g)]
  const lastTagMatch = tagMatches.at(-1)
  if (lastTagMatch) {
    const lastTagEnd = (lastTagMatch.index || 0) + lastTagMatch[0].length
    const trailing = fixed.slice(lastTagEnd).trim()
    if (trailing) {
      fixed = fixed.slice(0, lastTagEnd)
      fixes.push('Removed trailing text after final XML tag')
    }
  }

  const nonRootCellIds = Array.from(fixed.matchAll(/<mxCell\b[^>]*\bid\s*=\s*["']([^"']+)["']/gi))
    .map((match) => match[1])
    .filter((cellId) => cellId !== '0' && cellId !== '1')

  let droppedCells = 0
  if (fixed.includes('\n') && nonRootCellIds.length > 1) {
    let attemptsLeft = MAX_DROP_ITERATIONS
    while (attemptsLeft-- > 0) {
      const doc = new DOMParser().parseFromString(ensureMxFile(fixed), 'text/xml')
      const parseError = doc.querySelector('parsererror')
      if (!parseError) {
        break
      }

      const text = parseError.textContent || ''
      const lineMatch = text.match(/(\d+):\d+/)
      if (!lineMatch) {
        break
      }

      const lines = fixed.split('\n')
      const errorLine = Math.max(0, Number.parseInt(lineMatch[1], 10) - 1)
      let cellStart = errorLine
      while (cellStart > 0 && !lines[cellStart].includes('<mxCell')) {
        cellStart -= 1
      }

      let cellEnd = errorLine
      while (cellEnd < lines.length - 1) {
        const line = lines[cellEnd].trim()
        if (line.endsWith('/>') || line.includes('</mxCell>')) {
          break
        }
        cellEnd += 1
      }

      if (!lines[cellStart]?.includes('<mxCell')) {
        break
      }

      lines.splice(cellStart, cellEnd - cellStart + 1)
      fixed = lines.join('\n')
      droppedCells += 1
    }
  }

  if (droppedCells > 0) {
    fixes.push(`Dropped ${droppedCells} unfixable mxCell element(s)`)
  }

  return { fixed: ensureMxFile(fixed), fixes: Array.from(new Set(fixes)) }
}

export function validateAndFixXml(xml: string): DiagramValidationResult {
  const normalizedXml = ensureMxFile(xml)
  const initialError = validateMxCellStructure(normalizedXml)
  if (!initialError) {
    return { valid: true, error: null, fixed: null, fixes: [] }
  }

  const { fixed, fixes } = autoFixXml(normalizedXml)
  const finalError = validateMxCellStructure(fixed)

  if (!finalError) {
    return {
      valid: true,
      error: null,
      fixed,
      fixes
    }
  }

  return {
    valid: false,
    error: finalError,
    fixed: fixes.length > 0 ? fixed : null,
    fixes
  }
}

export function applyDiagramOperations(xmlContent: string, operations: DiagramOperation[]): ApplyOperationsResult {
  const parser = new DOMParser()
  const serializer = new XMLSerializer()
  const doc = parser.parseFromString(ensureMxFile(xmlContent), 'text/xml')
  const root = doc.querySelector('mxGraphModel > root')

  if (!root) {
    throw new Error('图表 XML 缺少 mxGraphModel/root 结构')
  }

  const cellMap = new Map<string, Element>()
  root.querySelectorAll('mxCell').forEach((cell) => {
    const cellId = cell.getAttribute('id')
    if (cellId) cellMap.set(cellId, cell)
  })

  const errors: OperationError[] = []

  for (const operation of operations) {
    if (operation.operation === 'update') {
      const existingCell = cellMap.get(operation.cell_id)
      if (!existingCell) {
        errors.push({
          type: 'update',
          cellId: operation.cell_id,
          message: `Cell with id="${operation.cell_id}" not found`
        })
        continue
      }

      if (!operation.new_xml) {
        errors.push({ type: 'update', cellId: operation.cell_id, message: 'new_xml is required for update operation' })
        continue
      }

      const newDoc = parser.parseFromString(`<wrapper>${operation.new_xml}</wrapper>`, 'text/xml')
      const newCell = newDoc.querySelector('mxCell')
      if (!newCell) {
        errors.push({ type: 'update', cellId: operation.cell_id, message: 'new_xml must contain an mxCell element' })
        continue
      }

      const newCellId = newCell.getAttribute('id')
      if (newCellId !== operation.cell_id) {
        errors.push({
          type: 'update',
          cellId: operation.cell_id,
          message: `ID mismatch: cell_id is "${operation.cell_id}" but new_xml has id="${newCellId}"`
        })
        continue
      }

      const importedNode = doc.importNode(newCell, true)
      existingCell.parentNode?.replaceChild(importedNode, existingCell)
      cellMap.set(operation.cell_id, importedNode)
      continue
    }

    if (operation.operation === 'add') {
      if (cellMap.has(operation.cell_id)) {
        errors.push({
          type: 'add',
          cellId: operation.cell_id,
          message: `Cell with id="${operation.cell_id}" already exists`
        })
        continue
      }

      if (!operation.new_xml) {
        errors.push({ type: 'add', cellId: operation.cell_id, message: 'new_xml is required for add operation' })
        continue
      }

      const newDoc = parser.parseFromString(`<wrapper>${operation.new_xml}</wrapper>`, 'text/xml')
      const newCell = newDoc.querySelector('mxCell')
      if (!newCell) {
        errors.push({ type: 'add', cellId: operation.cell_id, message: 'new_xml must contain an mxCell element' })
        continue
      }

      const newCellId = newCell.getAttribute('id')
      if (newCellId !== operation.cell_id) {
        errors.push({
          type: 'add',
          cellId: operation.cell_id,
          message: `ID mismatch: cell_id is "${operation.cell_id}" but new_xml has id="${newCellId}"`
        })
        continue
      }

      const importedNode = doc.importNode(newCell, true)
      root.appendChild(importedNode)
      cellMap.set(operation.cell_id, importedNode)
      continue
    }

    if (operation.cell_id === '0' || operation.cell_id === '1') {
      errors.push({
        type: 'delete',
        cellId: operation.cell_id,
        message: `Cannot delete root cell "${operation.cell_id}"`
      })
      continue
    }

    const existingCell = cellMap.get(operation.cell_id)
    if (!existingCell) {
      continue
    }

    const cellsToDelete = new Set<string>()
    const collectDescendants = (cellId: string) => {
      if (cellsToDelete.has(cellId)) return
      cellsToDelete.add(cellId)

      root.querySelectorAll(`mxCell[parent="${cellId}"]`).forEach((child) => {
        const childId = child.getAttribute('id')
        if (childId && childId !== '0' && childId !== '1') {
          collectDescendants(childId)
        }
      })
    }

    collectDescendants(operation.cell_id)

    root.querySelectorAll('mxCell').forEach((cell) => {
      const edgeId = cell.getAttribute('id')
      const source = cell.getAttribute('source')
      const target = cell.getAttribute('target')
      if (
        edgeId &&
        !cellsToDelete.has(edgeId) &&
        ((source && cellsToDelete.has(source)) || (target && cellsToDelete.has(target)))
      ) {
        cellsToDelete.add(edgeId)
      }
    })

    for (const cellId of cellsToDelete) {
      const cell = cellMap.get(cellId)
      if (cell?.parentNode) {
        cell.parentNode.removeChild(cell)
      }
      cellMap.delete(cellId)
    }
  }

  return {
    result: serializer.serializeToString(doc),
    errors
  }
}
