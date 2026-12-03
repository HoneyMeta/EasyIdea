/**
 * Markdown <-> HTML bridge for the rich (TipTap) editor.
 *
 * Markdown is the stored format; the editor works on HTML. Both directions
 * must round-trip the constructs the editor understands:
 * - task lists (`- [ ] item`) <-> `ul[data-type=taskList] > li[data-type=taskItem]`
 * - `$inline$` / `$$block$$` math <-> elements carrying `data-type` + `data-latex`
 * - YAML front matter <-> `div[data-type=yaml-front-matter][data-content]`
 * - GFM tables, `<br>`, `<u>`, strikethrough and non-HTML ("custom") tags,
 *   which are kept as literal text: the editor gets them escaped, as text it
 *   cannot drop, and they are written back as they were typed.
 * Rendered block elements also carry the 1-based source line of the markdown
 * they came from (MARKDOWN_SOURCE_LINE_ATTR), used to sync scroll positions.
 */
import { loggerService } from '@logger'
import { MARKDOWN_SOURCE_LINE_ATTR } from '@renderer/components/RichEditor/constants'
import type { TurndownPlugin } from '@truto/turndown-plugin-gfm'
import he from 'he'
import htmlTags, { type HtmlTags } from 'html-tags'
import * as htmlparser2 from 'htmlparser2'
import MarkdownIt from 'markdown-it'
import TurndownService from 'turndown'

const log = loggerService.withContext('markdownConverter')

/** Comment the HTML->markdown pass leaves after task items that used the `<div><p>` layout. */
const DIV_FORMAT_MARKER = '<!-- div-format -->'
const BLOCK_MATH = '[data-type="block-math"]'
const INLINE_MATH = '[data-type="inline-math"]'

const isStandardTag = (name: string): boolean => htmlTags.includes(name as HtmlTags)
const encodeNumeric = (text: string): string => he.encode(text, { useNamedReferences: false })
const encodeNamed = (text: string): string => he.encode(text, { useNamedReferences: true })
const decodeLoose = (text: string): string => he.decode(text, { isAttributeValue: false, strict: false })

// ---------------------------------------------------------------------------
// markdown -> HTML
// ---------------------------------------------------------------------------

type RenderRule = NonNullable<MarkdownIt['renderer']['rules'][string]>

/** The parts of markdown-it's block state the custom block rules read. */
interface BlockState {
  src: string
  bMarks: number[]
  eMarks: number[]
  tShift: number[]
  line: number
  push: (
    type: string,
    tag: string,
    nesting: number
  ) => { content: string; block: boolean; map: [number, number] | null }
}

/** The parts of markdown-it's inline state the inline math rule reads. */
interface InlineState {
  src: string
  pos: number
  posMax: number
  push: (type: string, tag: string, nesting: number) => { content: string }
}

/** Source of line `n` without its leading indentation. */
const lineAfterIndent = (state: BlockState, n: number): string =>
  state.src.slice(state.bMarks[n] + state.tShift[n], state.eMarks[n])

/** Source of line `n` exactly as written, indentation included. */
const rawLine = (state: BlockState, n: number): string => state.src.slice(state.bMarks[n], state.eMarks[n])

/** Adds the source-line attribute to the first tag of `html` when the token knows its position. */
function tagSourceLine(token: { map?: [number, number] | null }, html: string): string {
  const range = token.map
  if (!range || range.length < 2) return html
  return html.replace(/(\s*\/?>)/, ` ${MARKDOWN_SOURCE_LINE_ATTR}="${range[0] + 1}"$1`)
}

/** Block tags that get a source-line attribute through the default renderer. */
const LINE_TAGGED_RULES = ['paragraph', 'heading', 'blockquote', 'bullet_list', 'ordered_list', 'list_item', 'table']
  .map((block) => `${block}_open`)
  .concat('hr')

/** Code is always entity-encoded so tags inside it (JSX, XML) stay text. */
const renderCodeBlock: RenderRule = (tokens, idx) => {
  const { info, content } = tokens[idx]
  const languageClass = info ? ` class="language-${info.trim()}"` : ''
  return tagSourceLine(tokens[idx], `<pre><code${languageClass}>${encodeNumeric(content)}</code></pre>`)
}

function installRenderers(md: MarkdownIt): void {
  const rules = md.renderer.rules
  for (const name of LINE_TAGGED_RULES) {
    const inherited = rules[name]
    rules[name] = (tokens, idx, options, env, self) => {
      const html = inherited ? inherited(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options)
      return tagSourceLine(tokens[idx], html)
    }
  }
  rules.code_block = renderCodeBlock
  rules.fence = renderCodeBlock
  rules.code_inline = (tokens, idx) => `<code>${encodeNumeric(tokens[idx].content)}</code>`
  // raw HTML in the markdown: custom tags become text (the editor would drop them as unknown elements)
  rules.html_inline = (tokens, idx) => escapeCustomTags(tokens[idx].content)
  rules.html_block = (tokens, idx) => {
    const html = tokens[idx].content
    return isLoneCustomTag(html) ? `<p>${escapeCustomTags(html)}</p>` : escapeCustomTags(html)
  }
}

/** An opening or closing tag as CommonMark reads raw HTML (attribute values may hold `>` when quoted). */
const RAW_TAG =
  /<\/?([A-Za-z][A-Za-z0-9-]*)(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^"'=<>`\s]+|'[^']*'|"[^"]*"))?)*\s*\/?>/g

/** Raw HTML with the tags that are not standard HTML written as text; everything else is left as it is. */
const escapeCustomTags = (html: string): string =>
  html.replace(RAW_TAG, (tag, name: string) => (isStandardTag(name.toLowerCase()) ? tag : escapeAngles(tag)))

/**
 * YAML front matter: a `---` line at the very top up to the next line that is
 * exactly `---`. The block keeps its original text (including the closing
 * fence) so the reverse conversion can restore it byte for byte.
 */
function frontMatterPlugin(md: MarkdownIt): void {
  const parse = (raw: unknown, startLine: number, endLine: number, silent: boolean): boolean => {
    const state = raw as BlockState
    if (startLine !== 0 || !lineAfterIndent(state, 0).startsWith('---')) return false
    if (silent) return true // only asked whether a block starts here

    let closing = 1
    while (closing < endLine && rawLine(state, closing).trim() !== '---') closing++
    if (closing >= endLine) return false

    const body: string[] = []
    for (let n = 1; n < closing; n++) body.push(rawLine(state, n))
    const block = state.push('yaml_front_matter', 'div', 0)
    block.block = true
    block.map = [0, closing + 1]
    block.content = `${body.join('\n')}\n${rawLine(state, closing)}`
    state.line = closing + 1
    return true
  }
  md.block.ruler.before('table', 'yaml_front_matter', parse)

  md.renderer.rules.yaml_front_matter = (tokens, idx) => {
    const yaml = tokens[idx]?.content ?? ''
    return tagSourceLine(
      tokens[idx],
      `<div data-type="yaml-front-matter" data-content="${encodeNumeric(yaml)}">${yaml}</div>`
    )
  }
}

/** Finds the line that closes a multi-line `$$` block and returns the formula between the fences. */
function readMultilineMath(
  state: BlockState,
  startLine: number,
  endLine: number
): { tex: string; last: number } | null {
  for (let n = startLine + 1; n < endLine; n++) {
    const text = lineAfterIndent(state, n)
    const fence = text.indexOf('$$')
    if (fence === -1) continue

    const parts: string[] = []
    const afterOpening = lineAfterIndent(state, startLine).slice(2)
    if (afterOpening.trim()) parts.push(afterOpening)
    for (let mid = startLine + 1; mid < n; mid++) parts.push(lineAfterIndent(state, mid))
    const beforeClosing = text.slice(0, fence)
    if (beforeClosing.trim()) parts.push(beforeClosing)
    return { tex: parts.join('\n').trim(), last: n }
  }
  return null
}

/**
 * `$$...$$` (one line or several) becomes a block-math element and `$...$`
 * within a single line becomes inline math. The formula is stored in
 * `data-latex`, which is what TipTap's math extension reads.
 */
function mathPlugin(md: MarkdownIt): void {
  const parseBlock = (raw: unknown, startLine: number, endLine: number, silent: boolean): boolean => {
    const state = raw as BlockState
    const from = state.bMarks[startLine] + state.tShift[startLine]
    const lineEnd = state.eMarks[startLine]
    if (from + 2 > lineEnd || !state.src.startsWith('$$', from)) return false
    if (silent) return true // only asked whether a block starts here

    let tex: string
    let last = startLine
    const sameLine = state.src.indexOf('$$', from + 2)
    if (sameLine !== -1 && sameLine <= lineEnd - 2) {
      tex = state.src.slice(from + 2, sameLine).trim()
    } else {
      const found = readMultilineMath(state, startLine, endLine)
      if (!found) return false
      ;({ tex, last } = found)
    }

    const block = state.push('math_block', 'div', 0)
    block.block = true
    block.map = [startLine, last]
    block.content = tex
    state.line = last + 1
    return true
  }

  const parseInline = (raw: unknown, silent: boolean): boolean => {
    const state = raw as InlineState
    const open = state.pos
    if (open >= state.posMax || state.src[open] !== '$') return false
    const end = state.src.indexOf('$', open + 1)
    if (end === -1 || end > state.posMax) return false
    const tex = state.src.slice(open + 1, end)
    if (tex.includes('\n')) return false
    if (!silent) state.push('math_inline', 'span', 0).content = tex.trim()
    state.pos = end + 1
    return true
  }

  md.block.ruler.before('fence', 'math_block', parseBlock)
  md.inline.ruler.before('emphasis', 'math_inline', parseInline)
  md.renderer.rules.math_block = (tokens, idx) => {
    const tex = encodeNamed(tokens[idx]?.content ?? '')
    return tagSourceLine(tokens[idx], `<div data-latex="${tex}" data-type="block-math"></div>`)
  }
  md.renderer.rules.math_inline = (tokens, idx) =>
    `<span data-latex="${encodeNamed(tokens[idx]?.content ?? '')}" data-type="inline-math"></span>`
}

type CoreState = Parameters<Parameters<MarkdownIt['core']['ruler']['after']>[2]>[0]
type MdToken = CoreState['tokens'][number]

/** `[ ]` / `[x]` at the start of an item's text, with what follows it. */
const TASK_ITEM = /^(\s*)\[([x ])\](\s+(.*))?$/
const STARTS_WITH_TASK_BOX = /^\s*\[[ x]\](\s|$)/

/** Does the bullet list opened at `open` contain a task item before its first closing token? */
function listHasTaskItem(tokens: MdToken[], open: number): boolean {
  for (let j = open + 1; j < tokens.length && tokens[j].type !== 'bullet_list_close'; j++) {
    if (tokens[j].type === 'inline' && STARTS_WITH_TASK_BOX.test(tokens[j].content)) return true
  }
  return false
}

function lastIndexOfType(tokens: MdToken[], before: number, type: string): number {
  for (let j = before - 1; j >= 0; j--) if (tokens[j].type === type) return j
  return -1
}

/**
 * Turns the checkbox text of one task item into markup. Returns the index the
 * caller should continue from (it changes when the paragraph is replaced).
 */
function convertTaskItem(state: CoreState, index: number, divLayout: boolean): number {
  const { tokens } = state
  const inline = tokens[index]
  const match = TASK_ITEM.exec(inline.content)
  if (!match) return index

  const checked = match[2] === 'x'
  const text = match[4] || ''
  const box = `<input type="checkbox"${checked ? ' checked' : ''} disabled>`
  const item = lastIndexOfType(tokens, index, 'list_item_open')
  if (item >= 0) tokens[item].attrSet('data-checked', String(checked))

  const paragraph = lastIndexOfType(tokens, index, 'paragraph_open')
  if (paragraph >= 0 && divLayout) {
    // The editor produced `<label/><div><p>text</p></div>`: emit that layout instead of the paragraph.
    const html = new state.Token('html_inline', '', 0)
    html.content = `<label>${box}</label><div><p>${text}</p></div>`
    tokens.splice(paragraph, 3, html)
    return paragraph
  }

  const label = new state.Token('html_inline', '', 0)
  label.content = text ? `<label>${box} ${text}</label>` : `<label>${box}</label>`
  inline.content = text
  inline.children = [label]
  return index
}

const setAttrs = (token: MdToken, attrs: Record<string, string>): void =>
  Object.entries(attrs).forEach(([name, value]) => token.attrSet(name, value))

/** Marks bullet lists that contain `[ ]`/`[x]` items as TipTap task lists. */
function markTaskLists(state: CoreState): void {
  const list = state.tokens
  const divLayout = state.src.includes(DIV_FORMAT_MARKER)
  let inTaskList = false
  for (let at = 0; at < list.length; at++) {
    switch (list[at].type) {
      case 'bullet_list_open':
        if (listHasTaskItem(list, at)) {
          inTaskList = true
          setAttrs(list[at], { 'data-type': 'taskList', class: 'task-list' })
        }
        break
      case 'bullet_list_close':
        inTaskList = false
        break
      case 'list_item_open':
        if (inTaskList) setAttrs(list[at], { 'data-type': 'taskItem', class: 'task-list-item' })
        break
      case 'inline':
        if (inTaskList) at = convertTaskItem(state, at, divLayout)
        break
    }
  }
}

function taskListPlugin(md: MarkdownIt): void {
  md.core.ruler.after('inline', 'task_list', markTaskLists)
}

const markdownParser = (() => {
  const md = new MarkdownIt({ html: true, xhtmlOut: true, breaks: false, linkify: false, typographer: false })
  installRenderers(md)
  md.use(frontMatterPlugin)
  md.use(taskListPlugin)
  md.use(mathPlugin)
  return md
})()

/** `![alt](file://... "title")`: local images are emitted as `<img>` directly so paths with spaces survive. */
const LOCAL_IMAGE = /!\[([^\]]*)\]\(([^)]+?)(?:\s+"([^"]*)")?\)/g

function inlineLocalImages(markdown: string): string {
  return markdown.replace(LOCAL_IMAGE, (whole, alt: string, src: string, title?: string) => {
    if (!src.startsWith('file://')) return whole
    return `<img src="${src.trim()}" alt="${alt || ''}"${title ? ` title="${title}"` : ''} />`
  })
}

/** An HTML block that is a single unknown tag such as `<abc>`: as text it needs a paragraph. */
function isLoneCustomTag(html: string): boolean {
  const tag = /^<([a-zA-Z][^>\s]*)\/?>$/.exec(html.trim())
  return Boolean(tag) && !isStandardTag(tag![1].toLowerCase())
}

/** Brings task lists that went through the `<div><p>` layout back to the editor's own spacing. */
function tidyTaskListHtml(html: string): string {
  if (!html.includes('data-type="taskList"') || !html.includes('data-type="taskItem"')) return html
  const cleaned = html.replace(/\s*<!-- div-format -->\s*/g, '')
  if (!cleaned.includes('<div><p>') || !cleaned.includes('</p></div>')) return cleaned
  const itemCount = cleaned.match(/<li[^>]*data-type="taskItem"/g)?.length ?? 0
  if (itemCount > 1) return cleaned.replace(/(<\/div>)<\/li>/g, '$1\n</li>')
  return cleaned.replace(/(<li[^>]*>)\s+/g, '$1').replace(/\s+(<\/li>)/g, '$1')
}

// ---------------------------------------------------------------------------
// HTML -> markdown
// ---------------------------------------------------------------------------

const escapeAngles = (tag: string): string => tag.replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * Entity-encodes the brackets of tags that are not standard HTML (e.g.
 * `<custom-tag>`), so turndown keeps them as text instead of dropping them.
 * Standard tags pass through untouched.
 */
function protectCustomTags(html: string): string {
  let out = ''
  let cursor = 0
  const handledCloseTags = new Set<number>()

  const scanner = new htmlparser2.Parser({
    onopentagname(name) {
      const { startIndex: from, endIndex: to } = scanner
      const tag = html.slice(from, to + 1)
      out += html.slice(cursor, from) + (isStandardTag(name) ? tag : escapeAngles(tag))
      cursor = to + 1
    },
    onclosetag(name) {
      const { startIndex: from, endIndex: to } = scanner
      // Implied or repeated closings (malformed HTML) have no text of their own left to copy.
      if (handledCloseTags.has(to) || to + 1 <= cursor) return
      handledCloseTags.add(to)
      const tag = html.slice(from, to + 1)
      const written = /<\/([^>]+)>/.exec(tag)?.[1] ?? name
      out += html.slice(cursor, from) + (isStandardTag(written) ? tag : escapeAngles(tag))
      cursor = to + 1
    },
    onend() {
      out += html.slice(cursor)
    }
  })
  scanner.write(html)
  scanner.end()
  return out
}

/**
 * A character put inside every inline formula before the conversion. Turndown takes an empty inline element
 * for blank and drops the whitespace after it, so `$x$ and` came back as `$x$and`; with a character inside,
 * the formula is an ordinary element and the inlineMath rule writes it out. (Private use: turndown neither
 * escapes nor collapses it, and the rule does not write it.)
 */
const FORMULA_FILLER = '\uE000'

/** Puts {@link FORMULA_FILLER} into each inline-math element, leaving the rest of the HTML as it is. */
function fillInlineMath(html: string): string {
  if (!html.includes('inline-math')) return html
  const insertAt: number[] = []
  const scanner = new htmlparser2.Parser({
    onopentag(name, attributes) {
      if (name === 'span' && attributes['data-type'] === 'inline-math') insertAt.push(scanner.endIndex + 1)
    }
  })
  scanner.write(html)
  scanner.end()
  let out = ''
  let from = 0
  for (const at of insertAt) {
    out += html.slice(from, at) + FORMULA_FILLER
    from = at
  }
  return out + html.slice(from)
}

/** `$...$` / `$$...$$` text for an element that stores its formula in `data-latex`. */
const latexOf = (element: Element, fence: '$' | '$$'): string =>
  `${fence}${decodeLoose(element.getAttribute('data-latex') || '')}${fence}`

/** Block math elements are empty, so turndown sends them through its blank-node hook. */
function blankNodeToMarkdown(_content: string, node: TurndownService.Node): string {
  const element = node as HTMLElement
  if (element.nodeName === 'DIV' && element.getAttribute?.('data-type') === 'block-math') {
    return `${latexOf(element, '$$')}\n\n`
  }
  return (node as Node & { isBlock?: boolean }).isBlock ? '\n\n' : ''
}

/** One GFM cell: math wins over text; text is single-line, pipe-escaped and at least 3 wide. */
function cellText(content: string, cell: Element): string {
  const blockMath = cell.querySelector(BLOCK_MATH)
  if (blockMath) return latexOf(blockMath, '$$')
  const inlineMath = cell.querySelector(INLINE_MATH)
  if (inlineMath) return latexOf(inlineMath, '$')
  return content.trim().replace(/\s+/g, ' ').replace(/\|/g, '\\|').padEnd(3, ' ')
}

function renderCell(content: string, cell: Element): string {
  const position = cell.parentNode ? Array.prototype.indexOf.call(cell.parentNode.childNodes, cell) : 0
  const span = parseInt(cell.getAttribute?.('colspan') || '1', 10)
  const extraColumns = Number.isNaN(span) || span < 1 ? 0 : span - 1
  return `${position === 0 ? '| ' : ' '}${cellText(content, cell)} |${'   |'.repeat(extraColumns)}`
}

function renderRow(content: string, row: Element): string {
  if (!content.trim()) return ''
  let divider = ''
  if (row.parentNode?.nodeName === 'THEAD' && row.closest('table')) {
    const columns = row.querySelectorAll('th, td').length
    divider = Array.from({ length: columns }, (_, i) => (i === 0 ? '| --- |' : ' --- |')).join('')
  }
  return divider ? `\n${content}\n${divider}` : `\n${content}`
}

/** Collapses the rows into a table, adding a `---` divider after the first row when no header produced one. */
function renderTable(content: string): string {
  const rows = content
    .replace(/\n+/g, '\n')
    .trim()
    .split('\n')
    .filter((row) => row.trim())
  if (rows.length === 0) return ''
  const hasDivider = rows.length >= 2 && /\|\s*-+/.test(rows[1])
  const columns = (rows[0].match(/\|/g) ?? []).length - 1
  if (!hasDivider && columns > 0) rows.splice(1, 0, `|${' --- |'.repeat(columns)}`)
  return `\n\n${rows.join('\n')}\n\n`
}

const tablePlugin: TurndownPlugin = (service) => {
  service.addRule('tableCell', {
    filter: ['th', 'td'],
    replacement: (content, node) => renderCell(content, node as Element)
  })
  service.addRule('tableRow', { filter: 'tr', replacement: (content, node) => renderRow(content, node as Element) })
  service.addRule('table', { filter: 'table', replacement: renderTable })
  service.addRule('tableSection', { filter: ['thead', 'tbody', 'tfoot'], replacement: (content) => content })
}

const hasDataType = (node: Node, nodeName: string, type: string): boolean =>
  node.nodeName === nodeName && (node as Element).getAttribute?.('data-type') === type

const taskListTurndownPlugin: TurndownPlugin = (service) => {
  service.addRule('taskListItems', {
    filter: (node) => hasDataType(node, 'LI', 'taskItem'),
    replacement: (_content, node) => {
      const item = node as Element
      const box = item.querySelector('input[type="checkbox"]') as HTMLInputElement | null
      const mark = box?.checked || item.getAttribute('data-checked') === 'true' ? '[x]' : '[ ]'
      const divParagraph = item.querySelector('div p')
      if (divParagraph) return `- ${mark} ${divParagraph.textContent?.trim() || ''} ${DIV_FORMAT_MARKER}\n\n`
      return `- ${mark} ${item.textContent?.trim() || ''}\n\n`
    }
  })
  service.addRule('taskList', {
    filter: (node) => hasDataType(node, 'UL', 'taskList'),
    replacement: (content) => content
  })
}

const turndown = (() => {
  const service = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    fence: '```',
    emDelimiter: '*',
    strongDelimiter: '**',
    blankReplacement: blankNodeToMarkdown
  })
  service.addRule('strikethrough', { filter: ['del', 's'], replacement: (content) => `~~${content}~~` })
  service.addRule('underline', { filter: ['u'], replacement: (content) => `<u>${content}</u>` })
  service.addRule('br', { filter: 'br', replacement: () => '<br>' })
  service.addRule('inlineMath', {
    filter: (node) => hasDataType(node, 'SPAN', 'inline-math'),
    replacement: (_content, node) => latexOf(node as Element, '$')
  })
  service.addRule('yamlFrontMatter', {
    filter: (node) => hasDataType(node, 'DIV', 'yaml-front-matter'),
    replacement: (_content, node) => {
      // data-content holds the whole block including the closing fence; only the opening one may be missing.
      const yaml = decodeLoose((node as Element).getAttribute?.('data-content') || '')
      return yaml.startsWith('---') ? yaml : `---\n${yaml}`
    }
  })
  service.use([tablePlugin, taskListTurndownPlugin])
  return service
})()

/**
 * Turndown escapes every `[` and `]`. Undo that so `[foo]` and `[[foo]]` stay
 * as typed, except where the escaped brackets are followed by `(...)`, which
 * must stay escaped so the text does not turn into a link.
 */
function unescapeBrackets(markdown: string): string {
  const protectedLinks: string[] = []
  const masked = markdown.replace(/\\\[([^\]]*)\\\]\([^)]*\)/g, (link) => `__MDLINK_${protectedLinks.push(link) - 1}__`)
  let result = masked.replace(/\\\[/g, '[').replace(/\\\]/g, ']')
  protectedLinks.forEach((link, i) => {
    result = result.replace(`__MDLINK_${i}__`, link)
  })
  return result
}

// ---------------------------------------------------------------------------
// public API
// ---------------------------------------------------------------------------

/** Converts editor HTML to markdown. Returns '' for empty input or on failure. */
export const htmlToMarkdown = (input: string | null | undefined): string => {
  if (typeof input !== 'string' || input === '') return ''
  try {
    const markdown = turndown.turndown(protectCustomTags(fillInlineMath(input)))
    // rules that write an element's plain text (task items) would keep the filler
    return unescapeBrackets(he.decode(markdown)).replaceAll(FORMULA_FILLER, '')
  } catch (error) {
    log.error('Error converting HTML to Markdown:', error as Error)
    return ''
  }
}

/** Converts stored markdown to editor HTML. Returns '' for empty input or on failure. */
export const markdownToHtml = (input: string | null | undefined): string => {
  if (typeof input !== 'string' || input === '') return ''
  try {
    return tidyTaskListHtml(markdownParser.render(inlineLocalImages(input)))
  } catch (error) {
    log.error('Error converting Markdown to HTML:', error as Error)
    return ''
  }
}
