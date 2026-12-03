/**
 * 学位论文格式检查（确定性）：标题层级、图表题与编号/引用、参考文献引用与 GB/T 7714 基本项、
 * 摘要/关键词/目录/致谢、页边距与字号。规则用 JSON 描述，默认"通用学位论文"，学校可覆盖。
 * LaTeX 读源码检查；Word 只能读到纯文本，检查能从文本判断的部分（页面/字体设置需在 Word 里看）。
 */
import { checkCitationIntegrity, collectBibEntries } from './citationIntegrity'
import {
  type BibEntry,
  extractCitations,
  type LatexProjectSource,
  type LatexSourceFile,
  lineNumberAt,
  stripLatexComments
} from './latexSource'

export type FormatSeverity = 'error' | 'warning' | 'info'

export interface ThesisFormatRules {
  profile: string
  description?: string
  document: {
    requireChineseAbstract: boolean
    requireEnglishAbstract: boolean
    requireKeywords: boolean
    keywordCount?: { min: number; max: number }
    requireToc: boolean
    requireAcknowledgements: boolean
    requireBibliography: boolean
    /** 其它必须出现的章节标题关键词，如 "附录"、"攻读学位期间取得的成果" */
    requiredHeadings?: string[]
  }
  headings: {
    /** 允许的最大层级：1=章，2=节，3=小节，4=小小节 */
    maxDepth: number
  }
  floats: {
    requireCaption: boolean
    requireLabel: boolean
    requireReference: boolean
    figureCaptionPosition: 'above' | 'below' | 'any'
    tableCaptionPosition: 'above' | 'below' | 'any'
  }
  citations: {
    requireAllDefined: boolean
    requireAllCited: boolean
    style: 'gbt7714' | 'any'
    minReferences?: number
  }
  page: {
    paperSize: 'a4' | 'any'
    marginsCm?: { top?: number; bottom?: number; left?: number; right?: number }
    marginToleranceCm: number
    /** 正文字号（磅），小四 = 12 */
    fontSizePt?: number
    lineSpread?: number
  }
}

export const DEFAULT_THESIS_FORMAT_RULES: ThesisFormatRules = {
  profile: '通用学位论文',
  description:
    '常见高校学位论文的共同要求。各校规定不同（尤其页边距、字号、行距），以学校的撰写规范为准，可在 format-rules.json 中覆盖。',
  document: {
    requireChineseAbstract: true,
    requireEnglishAbstract: true,
    requireKeywords: true,
    keywordCount: { min: 3, max: 8 },
    requireToc: true,
    requireAcknowledgements: true,
    requireBibliography: true,
    requiredHeadings: []
  },
  headings: { maxDepth: 4 },
  floats: {
    requireCaption: true,
    requireLabel: true,
    requireReference: true,
    figureCaptionPosition: 'below',
    tableCaptionPosition: 'above'
  },
  citations: { requireAllDefined: true, requireAllCited: true, style: 'gbt7714' },
  page: {
    paperSize: 'a4',
    marginsCm: { top: 2.5, bottom: 2.5, left: 3, right: 2.5 },
    marginToleranceCm: 0.2,
    fontSizePt: 12
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function deepMerge<T>(base: T, override: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(override)) return (override === undefined ? base : override) as T
  const result: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined) continue
    result[key] = isPlainObject(result[key]) && isPlainObject(value) ? deepMerge(result[key], value) : value
  }
  return result as T
}

/** 学校规则只需写与默认不同的字段 */
export function mergeFormatRules(override?: unknown, base: ThesisFormatRules = DEFAULT_THESIS_FORMAT_RULES) {
  return deepMerge(base, override)
}

export const BUILTIN_FORMAT_PROFILES: Record<string, ThesisFormatRules> = {
  [DEFAULT_THESIS_FORMAT_RULES.profile]: DEFAULT_THESIS_FORMAT_RULES,
  开题报告: mergeFormatRules({
    profile: '开题报告',
    description: '开题报告：不要求摘要、关键词、目录和致谢，其余同通用学位论文。',
    document: {
      requireChineseAbstract: false,
      requireEnglishAbstract: false,
      requireKeywords: false,
      requireToc: false,
      requireAcknowledgements: false
    },
    headings: { maxDepth: 3 }
  })
}

/** 按 profile 名取内置规则，再叠加学校/项目的覆盖规则 */
export function resolveFormatRules(profile?: string, override?: unknown): ThesisFormatRules {
  const overrideProfile = isPlainObject(override) && typeof override.profile === 'string' ? override.profile : ''
  const base =
    BUILTIN_FORMAT_PROFILES[profile || ''] || BUILTIN_FORMAT_PROFILES[overrideProfile] || DEFAULT_THESIS_FORMAT_RULES
  return override === undefined ? base : mergeFormatRules(override, base)
}

export interface FormatIssue {
  rule: string
  severity: FormatSeverity
  location: string
  message: string
}

export interface FormatCheckReport {
  profile: string
  kind: 'latex' | 'text'
  summary: { errors: number; warnings: number; infos: number }
  issues: FormatIssue[]
  stats: Record<string, number | string | boolean>
}

function shortPath(filePath: string): string {
  const normalized = String(filePath || '').replace(/\\/g, '/')
  return normalized.slice(normalized.lastIndexOf('/') + 1) || normalized
}

function finalize(
  profile: string,
  kind: FormatCheckReport['kind'],
  issues: FormatIssue[],
  stats: FormatCheckReport['stats']
) {
  const order: Record<FormatSeverity, number> = { error: 0, warning: 1, info: 2 }
  const sorted = [...issues].sort((a, b) => order[a.severity] - order[b.severity])
  return {
    profile,
    kind,
    summary: {
      errors: issues.filter((issue) => issue.severity === 'error').length,
      warnings: issues.filter((issue) => issue.severity === 'warning').length,
      infos: issues.filter((issue) => issue.severity === 'info').length
    },
    issues: sorted,
    stats
  } satisfies FormatCheckReport
}

// ---------------- 共用：摘要/关键词/致谢等文本信号 ----------------

/** 中文标题字间常见的空白写法：空格、~、\quad、\qquad、\hspace{..} */
const GAP = String.raw`(?:\s|~|\\q?quad\b\s*|\\hspace\*?\{[^}]*\}\s*)*`
const ZH_ABSTRACT = new RegExp(String.raw`摘${GAP}要|\\begin\{c(?:n)?abstract\}|\\cabstract\b`)
const EN_ABSTRACT =
  /\\(?:chapter|section)\*?\s*\{\s*abstract\s*\}|\\begin\{(?:e|en|english)abstract\}|\\(?:e|english)abstract\b|^\s*abstract\s*[:：]?\s*$/im
const ZH_KEYWORDS = /(关键词|关键字)\s*[:：]?\s*\}?\s*([^\n]*)/
const EN_KEYWORDS = /key\s*words?\s*[:：]?\s*\}?\s*([^\n]*)/i
const LATEX_KEYWORD_COMMANDS = /\\(?:c?keywords|ekeywords)\s*\{([^}]*)\}/g
const ACK = new RegExp(String.raw`致${GAP}谢|acknowledg`, 'i')

function countKeywords(raw: string): number {
  return raw
    .replace(/\\[a-zA-Z]+\*?/g, ' ')
    .split(/[；;，,、]/)
    .map((item) => item.replace(/[{}\s]+/g, ' ').trim())
    .filter(Boolean).length
}

function checkFrontMatter(text: string, rules: ThesisFormatRules, issues: FormatIssue[]) {
  const doc = rules.document
  if (doc.requireChineseAbstract && !ZH_ABSTRACT.test(text)) {
    issues.push({ rule: 'abstract.zh', severity: 'error', location: '全文', message: '没有找到中文摘要。' })
  }
  if (doc.requireEnglishAbstract && !EN_ABSTRACT.test(text)) {
    issues.push({ rule: 'abstract.en', severity: 'error', location: '全文', message: '没有找到英文摘要（Abstract）。' })
  }
  if (doc.requireKeywords) {
    const zh = ZH_KEYWORDS.exec(text)
    const en = EN_KEYWORDS.exec(text)
    const commandValues = [...text.matchAll(LATEX_KEYWORD_COMMANDS)].map((match) => match[1])
    if (!zh && !en && commandValues.length === 0) {
      issues.push({ rule: 'keywords', severity: 'error', location: '全文', message: '没有找到关键词。' })
    } else if (doc.keywordCount) {
      const groups: Array<[string, string]> = []
      if (zh) groups.push(['中文关键词', zh[2]])
      if (en) groups.push(['英文关键词', en[1]])
      if (!zh && !en) commandValues.forEach((value, index) => groups.push([`关键词组 ${index + 1}`, value]))
      for (const [label, raw] of groups) {
        const count = countKeywords(raw)
        if (count > 0 && (count < doc.keywordCount.min || count > doc.keywordCount.max)) {
          issues.push({
            rule: 'keywords.count',
            severity: 'warning',
            location: label,
            message: `${label}有 ${count} 个，规则要求 ${doc.keywordCount.min}–${doc.keywordCount.max} 个。`
          })
        }
      }
    }
  }
  if (doc.requireAcknowledgements && !ACK.test(text)) {
    issues.push({ rule: 'acknowledgements', severity: 'warning', location: '全文', message: '没有找到致谢。' })
  }
  for (const heading of doc.requiredHeadings || []) {
    if (heading.trim() && !text.includes(heading.trim())) {
      issues.push({
        rule: 'requiredHeadings',
        severity: 'warning',
        location: '全文',
        message: `没有找到规则要求的部分："${heading.trim()}"。`
      })
    }
  }
}

const GBT_TYPE_MARKER =
  /\[(?:J|M|C|D|R|S|P|N|A|G|Z|K|DB|CP|EB|EB\/OL|J\/OL|M\/OL|C\/OL|D\/OL|DB\/OL|CP\/OL|N\/OL|R\/OL|S\/OL|P\/OL)\]/

// ---------------- LaTeX ----------------

const HEADING_LEVELS: Record<string, number> = {
  part: -1,
  chapter: 0,
  section: 1,
  subsection: 2,
  subsubsection: 3,
  paragraph: 4,
  subparagraph: 5
}

interface LocatedMatch {
  file: LatexSourceFile
  text: string
  index: number
}

function forEachMatch(
  files: Array<{ file: LatexSourceFile; text: string }>,
  pattern: RegExp,
  fn: (m: RegExpMatchArray, at: LocatedMatch) => void
) {
  for (const entry of files) {
    for (const match of entry.text.matchAll(pattern)) {
      fn(match, { file: entry.file, text: entry.text, index: match.index ?? 0 })
    }
  }
}

function loc(at: LocatedMatch, index = at.index): string {
  return `${shortPath(at.file.path)}:${lineNumberAt(at.text, index)}`
}

function toCm(value: string): number | null {
  const match = /^\s*(-?[\d.]+)\s*(cm|mm|in|pt|bp)?\s*$/i.exec(value)
  if (!match) return null
  const number = Number(match[1])
  switch ((match[2] || 'cm').toLowerCase()) {
    case 'mm':
      return number / 10
    case 'in':
      return number * 2.54
    case 'pt':
      return (number / 72.27) * 2.54
    case 'bp':
      return (number / 72) * 2.54
    default:
      return number
  }
}

export function parseGeometryOptions(options: string): {
  paper?: string
  margins: { top?: number; bottom?: number; left?: number; right?: number }
} {
  const margins: { top?: number; bottom?: number; left?: number; right?: number } = {}
  let paper: string | undefined
  for (const rawPart of options.split(',')) {
    const part = rawPart.trim()
    if (!part) continue
    if (/^(a4|a5|b5|letter)paper$/i.test(part)) {
      paper = part.toLowerCase().replace('paper', '')
      continue
    }
    const [rawKey, rawValue] = part.split('=').map((item) => item.trim())
    if (!rawValue) continue
    const key = rawKey.toLowerCase()
    if (key === 'paper') {
      paper = rawValue.toLowerCase().replace('paper', '')
      continue
    }
    const value = toCm(rawValue.replace(/[{}]/g, ''))
    if (value === null) continue
    if (key === 'margin') Object.assign(margins, { top: value, bottom: value, left: value, right: value })
    else if (key === 'hmargin') Object.assign(margins, { left: value, right: value })
    else if (key === 'vmargin') Object.assign(margins, { top: value, bottom: value })
    else if (key === 'top' || key === 'tmargin') margins.top = value
    else if (key === 'bottom' || key === 'bmargin') margins.bottom = value
    else if (key === 'left' || key === 'lmargin' || key === 'inner') margins.left = value
    else if (key === 'right' || key === 'rmargin' || key === 'outer') margins.right = value
  }
  return { paper, margins }
}

const CTEX_ZIHAO_PT: Record<string, number> = {
  '0': 42,
  '-0': 36,
  '1': 26,
  '-1': 24,
  '2': 22,
  '-2': 18,
  '3': 16,
  '-3': 15,
  '4': 14,
  '-4': 12,
  '5': 10.5,
  '-5': 9
}

export function checkLatexFormat(source: LatexProjectSource, rules: ThesisFormatRules): FormatCheckReport {
  const issues: FormatIssue[] = []
  const files = source.files.map((file) => ({ file, text: stripLatexComments(file.content) }))
  const allText = files.map((entry) => entry.text).join('\n')
  const mainText = files[0]?.text || ''

  // ---- 文档类 / 版面 ----
  const docClass = /\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}/.exec(mainText)
  const classOptions = docClass?.[1] || ''
  const className = (docClass?.[2] || '').trim()
  const isCtex = className.startsWith('ctex') || /\\usepackage\s*(?:\[[^\]]*\])?\s*\{ctex\}/.test(allText)
  const isStandardClass = /^(article|report|book|ctexart|ctexrep|ctexbook)$/.test(className)

  const geometryOptions: string[] = []
  for (const match of allText.matchAll(/\\usepackage\s*\[([^\]]*)\]\s*\{geometry\}/g)) geometryOptions.push(match[1])
  for (const match of allText.matchAll(/\\(?:geometry|newgeometry)\s*\{([^}]*)\}/g)) geometryOptions.push(match[1])
  const geometry = parseGeometryOptions([classOptions, ...geometryOptions].join(','))

  if (rules.page.paperSize === 'a4') {
    if (geometry.paper && geometry.paper !== 'a4') {
      issues.push({
        rule: 'page.paper',
        severity: 'error',
        location: '版面设置',
        message: `纸张是 ${geometry.paper}，规则要求 A4。`
      })
    } else if (!geometry.paper && isStandardClass && !isCtex) {
      issues.push({
        rule: 'page.paper',
        severity: 'warning',
        location: '版面设置',
        message: '没有指定 a4paper，标准文档类默认是 Letter 纸。'
      })
    }
  }

  const expectedMargins = rules.page.marginsCm || {}
  const hasMarginSetting = Object.values(geometry.margins).some((value) => value !== undefined)
  if (Object.keys(expectedMargins).length > 0) {
    if (!hasMarginSetting) {
      issues.push({
        rule: 'page.margins',
        severity: isStandardClass ? 'warning' : 'info',
        location: '版面设置',
        message: isStandardClass
          ? '没有用 geometry 设置页边距，使用的是文档类默认值，通常与学校要求不符。'
          : `页边距由文档类 ${className || '(未知)'} 决定，无法从源码核对，请对照学校规范。`
      })
    } else {
      for (const side of ['top', 'bottom', 'left', 'right'] as const) {
        const expected = expectedMargins[side]
        const actual = geometry.margins[side]
        if (expected === undefined || actual === undefined) continue
        if (Math.abs(expected - actual) > rules.page.marginToleranceCm) {
          const names = { top: '上', bottom: '下', left: '左', right: '右' }
          issues.push({
            rule: 'page.margins',
            severity: 'warning',
            location: '版面设置',
            message: `${names[side]}边距 ${actual.toFixed(2)} cm，规则要求 ${expected} cm。`
          })
        }
      }
    }
  }

  if (rules.page.fontSizePt) {
    const ptOption = /(?:^|,)\s*(\d{1,2})pt\s*(?:,|$)/.exec(classOptions)
    const zihaoOption = /zihao\s*=\s*(-?\d)/.exec(classOptions)
    let actual: number | undefined
    if (zihaoOption) actual = CTEX_ZIHAO_PT[zihaoOption[1]]
    else if (ptOption) actual = Number(ptOption[1])
    else if (isStandardClass) actual = isCtex ? 10.5 : 10
    if (actual !== undefined && Math.abs(actual - rules.page.fontSizePt) > 0.1) {
      issues.push({
        rule: 'page.fontSize',
        severity: 'warning',
        location: `\\documentclass[${classOptions}]{${className}}`,
        message: `正文字号约 ${actual} pt${zihaoOption || ptOption ? '' : '（文档类默认）'}，规则要求 ${rules.page.fontSizePt} pt。`
      })
    } else if (actual === undefined) {
      issues.push({
        rule: 'page.fontSize',
        severity: 'info',
        location: '版面设置',
        message: `字号由文档类 ${className || '(未知)'} 决定，无法从源码核对。`
      })
    }
  }

  if (rules.page.lineSpread) {
    const spread = /\\(?:linespread|setstretch)\s*\{([\d.]+)\}/.exec(allText)
    if (!spread) {
      issues.push({ rule: 'page.lineSpread', severity: 'info', location: '版面设置', message: '没有显式设置行距。' })
    } else if (Math.abs(Number(spread[1]) - rules.page.lineSpread) > 0.05) {
      issues.push({
        rule: 'page.lineSpread',
        severity: 'warning',
        location: '版面设置',
        message: `行距系数 ${spread[1]}，规则要求 ${rules.page.lineSpread}。`
      })
    }
  }

  // ---- 结构：摘要、关键词、目录、致谢 ----
  checkFrontMatter(allText, rules, issues)
  if (rules.document.requireToc && !/\\tableofcontents\b/.test(allText)) {
    issues.push({ rule: 'toc', severity: 'error', location: '全文', message: '没有 \\tableofcontents（目录）。' })
  }

  // ---- 标题层级 ----
  const headings: Array<{ level: number; command: string; title: string; at: LocatedMatch }> = []
  forEachMatch(
    files,
    /\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)(\*?)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g,
    (match, at) => {
      headings.push({ level: HEADING_LEVELS[match[1]], command: match[1] + match[2], title: match[3].trim(), at })
    }
  )
  const usesChapters = headings.some((heading) => heading.level === 0)
  const topLevel = usesChapters ? 0 : 1
  let previous: number | null = null
  let headingIssues = 0
  for (const heading of headings) {
    if (heading.level < topLevel) {
      previous = null
      continue
    }
    const depth = heading.level - topLevel + 1
    const isRunIn = heading.level >= 4
    if (depth > rules.headings.maxDepth && !heading.command.endsWith('*')) {
      issues.push({
        rule: 'headings.maxDepth',
        severity: isRunIn ? 'info' : 'warning',
        location: loc(heading.at),
        message: `\\${heading.command}{${heading.title}} 是第 ${depth} 级标题，规则最多 ${rules.headings.maxDepth} 级。`
      })
    }
    const expectedMax = previous === null ? topLevel : previous + 1
    if (heading.level > expectedMax && !isRunIn) {
      headingIssues += 1
      issues.push({
        rule: 'headings.gap',
        severity: 'warning',
        location: loc(heading.at),
        message: `标题层级跳级：\\${heading.command}{${heading.title}} 前面缺少上一级标题。`
      })
    }
    if (!isRunIn) previous = heading.level
  }

  // ---- 图表 ----
  const referencedLabels = new Set<string>()
  forEachMatch(
    files,
    /\\(?:ref|autoref|cref|Cref|pageref|eqref|subref|vref|nameref|labelcref)\*?\s*\{([^}]+)\}/g,
    (match) => {
      for (const label of match[1].split(',')) referencedLabels.add(label.trim())
    }
  )

  let figureCount = 0
  let tableCount = 0
  forEachMatch(files, /\\begin\{(figure|table|longtable|sidewaystable|sidewaysfigure)(\*?)\}/g, (match, at) => {
    const env = match[1]
    const star = match[2]
    const endToken = `\\end{${env}${star}}`
    const start = at.index + match[0].length
    const end = at.text.indexOf(endToken, start)
    const body = at.text.slice(start, end >= 0 ? end : undefined)
    const isFigure = env.includes('figure')
    const kindLabel = isFigure ? '图' : '表'
    if (isFigure) figureCount += 1
    else tableCount += 1

    const caption = /\\caption(\*?)\s*(?:\[[^\]]*\])?\s*\{/.exec(body)
    const labels = [...body.matchAll(/\\label\s*\{([^}]+)\}/g)].map((item) => item[1].trim())
    const where = loc(at)

    if (rules.floats.requireCaption && !caption) {
      issues.push({
        rule: 'floats.caption',
        severity: 'error',
        location: where,
        message: `${kindLabel}没有题注（\\caption）。`
      })
    } else if (caption?.[1] === '*') {
      issues.push({
        rule: 'floats.numbered',
        severity: 'warning',
        location: where,
        message: `${kindLabel}用了 \\caption*，不会编号。`
      })
    }
    if (rules.floats.requireLabel && labels.length === 0) {
      issues.push({
        rule: 'floats.label',
        severity: 'warning',
        location: where,
        message: `${kindLabel}没有 \\label，正文无法用 \\ref 引用它。`
      })
    }
    if (rules.floats.requireReference && labels.length > 0 && !labels.some((label) => referencedLabels.has(label))) {
      issues.push({
        rule: 'floats.referenced',
        severity: 'warning',
        location: where,
        message: `${kindLabel}（${labels.join(', ')}）在正文中没有被引用。`
      })
    }

    const position = isFigure ? rules.floats.figureCaptionPosition : rules.floats.tableCaptionPosition
    if (caption && position !== 'any' && env !== 'longtable') {
      const contentPattern = isFigure
        ? /\\includegraphics|\\begin\{(?:tikzpicture|subfigure|minipage)\}|\\input\{|\\fbox|\\rule/
        : /\\begin\{(?:tabular\*?|tabularx|tabulary|tblr|longtable|threeparttable)\}/
      const content = contentPattern.exec(body)
      if (content) {
        const captionAbove = caption.index < content.index
        if ((position === 'above') !== captionAbove) {
          issues.push({
            rule: 'floats.captionPosition',
            severity: 'warning',
            location: where,
            message: `${kindLabel}题应在${kindLabel === '图' ? '图' : '表'}的${position === 'above' ? '上方' : '下方'}。`
          })
        }
      }
    }
  })

  // ---- 引用与参考文献 ----
  const entries: BibEntry[] = collectBibEntries(source)
  const citations = extractCitations(source.files)
  const citationReport = checkCitationIntegrity({ citations, entries, missingFiles: source.missingFiles })
  const hasBibliography = /\\bibliography\s*\{|\\printbibliography|\\begin\{thebibliography\}/.test(allText)
  if (rules.document.requireBibliography && !hasBibliography) {
    issues.push({
      rule: 'bibliography',
      severity: 'error',
      location: '全文',
      message: '没有参考文献表（\\bibliography / \\printbibliography / thebibliography）。'
    })
  }
  for (const issue of citationReport.issues) {
    if (issue.type === 'undefined_citation' && rules.citations.requireAllDefined) {
      issues.push({
        rule: 'citations.defined',
        severity: 'error',
        location: issue.location,
        message: issue.explanation
      })
    } else if (
      issue.type === 'unused_bib_entry' &&
      rules.citations.requireAllCited &&
      issue.stat.entryType === 'bibitem'
    ) {
      issues.push({
        rule: 'citations.cited',
        severity: 'warning',
        location: issue.location,
        message: issue.explanation
      })
    } else if (issue.type === 'duplicate_bib_key' || issue.type === 'missing_source_file') {
      issues.push({
        rule: 'citations.files',
        severity: 'warning',
        location: issue.location,
        message: issue.explanation
      })
    }
  }
  const citedCount = citationReport.citedKeyCount
  if (rules.citations.minReferences && citedCount < rules.citations.minReferences) {
    issues.push({
      rule: 'citations.minReferences',
      severity: 'warning',
      location: '参考文献',
      message: `正文引用了 ${citedCount} 篇文献，规则要求至少 ${rules.citations.minReferences} 篇。`
    })
  }

  if (rules.citations.style === 'gbt7714') {
    const bibStyle = /\\bibliographystyle\s*\{([^}]+)\}/.exec(allText)?.[1] || ''
    const biblatex = /\\usepackage\s*\[([^\]]*)\]\s*\{biblatex\}/.exec(allText)?.[1] || ''
    const usesThebibliography = /\\begin\{thebibliography\}/.test(allText)
    const gbtStyle = /gb.?t?\s*7714|gb7714/i.test(`${bibStyle} ${biblatex}`)
    if (!usesThebibliography && hasBibliography && !gbtStyle) {
      issues.push({
        rule: 'citations.style',
        severity: 'warning',
        location: bibStyle ? `\\bibliographystyle{${bibStyle}}` : '参考文献设置',
        message: '参考文献样式不是 GB/T 7714（可用 gbt7714 宏包的 gbt7714-numerical，或 biblatex-gb7714-2015）。'
      })
    }
    for (const entry of entries) {
      if (entry.type === 'bibitem') {
        if (!GBT_TYPE_MARKER.test(entry.fields.raw || '')) {
          issues.push({
            rule: 'citations.gbtTypeMarker',
            severity: 'warning',
            location: `${shortPath(entry.file)}:${entry.line}`,
            message: `参考文献 ${entry.key} 缺少文献类型标识（如 [J]、[M]、[C]、[D]、[EB/OL]）。`
          })
        }
      } else if (entry.type === 'article' && citations.some((citation) => citation.key === entry.key)) {
        const missing = ['volume', 'pages'].filter((field) => !String(entry.fields[field] || '').trim())
        if (missing.length) {
          issues.push({
            rule: 'citations.gbtFields',
            severity: 'info',
            location: `${shortPath(entry.file)}:${entry.line}`,
            message: `期刊文献 ${entry.key} 缺少 ${missing.join('、')}，GB/T 7714 期刊条目通常需要卷(期)和页码。`
          })
        }
      }
    }
  }

  return finalize(rules.profile, 'latex', issues, {
    documentClass: className,
    headingCount: headings.length,
    headingIssues,
    figureCount,
    tableCount,
    citationCount: citationReport.citationCount,
    citedKeyCount: citedCount,
    bibEntryCount: entries.length
  })
}

// ---------------- Word / 纯文本 ----------------

const CN_NUM: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }

function parseChapterNumber(token: string): number {
  if (/^\d+$/.test(token)) return Number(token)
  if (token.length === 1) return CN_NUM[token] || 0
  if (token.startsWith('十')) return 10 + (CN_NUM[token[1]] || 0)
  if (token.length === 2 && token.endsWith('十')) return (CN_NUM[token[0]] || 0) * 10
  return (CN_NUM[token[0]] || 0) * 10 + (CN_NUM[token[2]] || 0)
}

function expandCitationNumbers(raw: string): number[] {
  const numbers: number[] = []
  for (const part of raw.split(/[,，;；]/)) {
    const range = /^\s*(\d+)\s*[-–—~]\s*(\d+)\s*$/.exec(part)
    if (range) {
      const from = Number(range[1])
      const to = Number(range[2])
      if (to >= from && to - from < 200) for (let n = from; n <= to; n += 1) numbers.push(n)
    } else if (/^\s*\d+\s*$/.test(part)) numbers.push(Number(part))
  }
  return numbers
}

export function checkPlainTextFormat(text: string, rules: ThesisFormatRules): FormatCheckReport {
  const issues: FormatIssue[] = []
  const lines = String(text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
  const at = (index: number) => `第 ${index + 1} 行`

  checkFrontMatter(lines.join('\n'), rules, issues)
  if (rules.document.requireToc && !/^\s*(目\s*录|contents)\s*$/im.test(text)) {
    issues.push({ rule: 'toc', severity: 'warning', location: '全文', message: '没有找到"目录"。' })
  }

  // 参考文献表起点
  const refHeadingIndex = lines.findIndex((line) => /^\s*(参\s*考\s*文\s*献|references|bibliography)\s*$/i.test(line))
  if (rules.document.requireBibliography && refHeadingIndex < 0) {
    issues.push({ rule: 'bibliography', severity: 'error', location: '全文', message: '没有找到"参考文献"标题。' })
  }
  const bodyEnd = refHeadingIndex >= 0 ? refHeadingIndex : lines.length

  // ---- 标题编号：第N章 / 1 / 1.1 / 1.1.1 ----
  let lastNumbers: number[] = []
  let headingCount = 0
  for (let i = 0; i < bodyEnd; i += 1) {
    const line = lines[i].trim()
    if (!line || line.length > 60 || /[。；;，,]$/.test(line)) continue
    let numbers: number[] | null = null
    const chapter = /^第\s*([0-9一二三四五六七八九十]+)\s*章\s*\S/.exec(line)
    const dotted = /^(\d+(?:\.\d+){0,4})\s+[^\d\s.]/.exec(line)
    if (chapter) numbers = [parseChapterNumber(chapter[1])]
    else if (dotted && !/^\d+\s*(?:年|月|日|%|个|项)/.test(line)) numbers = dotted[1].split('.').map(Number)
    if (!numbers || numbers.some((n) => !Number.isFinite(n) || n <= 0)) continue
    headingCount += 1
    const depth = numbers.length
    if (depth > rules.headings.maxDepth) {
      issues.push({
        rule: 'headings.maxDepth',
        severity: 'warning',
        location: at(i),
        message: `"${line}" 是第 ${depth} 级标题，规则最多 ${rules.headings.maxDepth} 级。`
      })
    }
    if (depth > lastNumbers.length + 1) {
      issues.push({
        rule: 'headings.gap',
        severity: 'warning',
        location: at(i),
        message: `"${line}" 层级跳级，缺少上一级标题。`
      })
    } else {
      const parent = numbers.slice(0, -1)
      const sameParent = parent.every((value, index) => lastNumbers[index] === value)
      const expected = depth <= lastNumbers.length && sameParent ? lastNumbers[depth - 1] + 1 : 1
      if (sameParent && numbers[depth - 1] !== expected && lastNumbers.length > 0) {
        issues.push({
          rule: 'headings.sequence',
          severity: 'warning',
          location: at(i),
          message: `"${line}" 编号不连续，按顺序应为 ${[...parent, expected].join('.')}。`
        })
      }
    }
    lastNumbers = numbers
  }

  // ---- 图表题与正文引用 ----
  const captionPattern = /^\s*(图|表|figure|fig\.|table)\s*(\d+(?:\s*[-.．]\s*\d+)?)\s*\S/i
  const captions: Array<{ kind: '图' | '表'; number: string; line: number }> = []
  for (let i = 0; i < bodyEnd; i += 1) {
    const match = captionPattern.exec(lines[i])
    if (!match || lines[i].trim().length > 120) continue
    const kind = /^(图|figure|fig\.)$/i.test(match[1]) ? '图' : '表'
    captions.push({ kind, number: match[2].replace(/\s+/g, '').replace('．', '.'), line: i })
  }
  const seen = new Map<string, number>()
  for (const caption of captions) {
    const key = `${caption.kind}${caption.number}`
    if (seen.has(key)) {
      issues.push({
        rule: 'floats.numbered',
        severity: 'warning',
        location: at(caption.line),
        message: `${key} 编号重复（第 ${(seen.get(key) || 0) + 1} 行已有）。`
      })
    } else seen.set(key, caption.line)
  }
  if (rules.floats.requireReference) {
    const captionLines = new Set(captions.map((caption) => caption.line))
    const bodyText = lines.filter((_, index) => index < bodyEnd && !captionLines.has(index)).join('\n')
    for (const caption of captions) {
      const number = caption.number.replace('.', '[.．-]')
      const pattern =
        caption.kind === '图'
          ? new RegExp(`(图|Fig\\.?|Figure)\\s*${number}(?![\\d.．-]*\\d)`, 'i')
          : new RegExp(`(表|Table)\\s*${number}(?![\\d.．-]*\\d)`, 'i')
      if (!pattern.test(bodyText)) {
        issues.push({
          rule: 'floats.referenced',
          severity: 'warning',
          location: at(caption.line),
          message: `${caption.kind}${caption.number} 在正文中没有被引用。`
        })
      }
    }
  }

  // ---- [n] 引用与参考文献表 ----
  const cited = new Set<number>()
  for (let i = 0; i < bodyEnd; i += 1) {
    for (const match of lines[i].matchAll(/\[(\d+(?:\s*[-–—~,，]\s*\d+)*)\]/g)) {
      for (const n of expandCitationNumbers(match[1])) cited.add(n)
    }
  }
  const listed = new Map<number, { line: number; text: string }>()
  if (refHeadingIndex >= 0) {
    for (let i = refHeadingIndex + 1; i < lines.length; i += 1) {
      const item = /^\s*\[(\d+)\]\s*(.+)$/.exec(lines[i]) || /^\s*(\d+)[.、]\s+(.+)$/.exec(lines[i])
      if (item) listed.set(Number(item[1]), { line: i, text: item[2] })
      else if (/^\s*(致\s*谢|附\s*录|acknowledg)/i.test(lines[i])) break
    }
  }
  if (refHeadingIndex >= 0) {
    for (const n of [...cited].sort((a, b) => a - b)) {
      if (!listed.has(n) && rules.citations.requireAllDefined) {
        issues.push({
          rule: 'citations.defined',
          severity: 'error',
          location: '正文',
          message: `正文引用了 [${n}]，参考文献表里没有第 ${n} 条。`
        })
      }
    }
    for (const [n, item] of listed) {
      if (!cited.has(n) && rules.citations.requireAllCited) {
        issues.push({
          rule: 'citations.cited',
          severity: 'warning',
          location: at(item.line),
          message: `参考文献 [${n}] 在正文中没有被引用。`
        })
      }
      if (rules.citations.style === 'gbt7714' && !GBT_TYPE_MARKER.test(item.text)) {
        issues.push({
          rule: 'citations.gbtTypeMarker',
          severity: 'warning',
          location: at(item.line),
          message: `参考文献 [${n}] 缺少文献类型标识（如 [J]、[M]、[C]、[D]、[EB/OL]）。`
        })
      }
    }
  }

  issues.push({
    rule: 'page',
    severity: 'info',
    location: '版面设置',
    message: 'Word 文件只检查了文本内容；纸张、页边距、字号、行距请在 Word 的页面与段落设置里核对。'
  })

  return finalize(rules.profile, 'text', issues, {
    headingCount,
    captionCount: captions.length,
    citedCount: cited.size,
    referenceListCount: listed.size
  })
}
