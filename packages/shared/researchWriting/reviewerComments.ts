/**
 * 审稿意见的确定性拆分与回复信拼装。
 * - splitReviewerComments：按"Reviewer 1 / 审稿人一 / Editor"分段，再按"Comment 1 / 意见1 / (1) / 1."等编号拆条；
 *   每条原文逐字保留（只去掉编号标签本身），拆不出的文字放在 preamble 里返回，不丢弃。
 * - buildResponseLetterMarkdown：回复信里的意见原文一律取自拆分结果，模型只提供回复与改动位置。
 */

export interface ReviewerComment {
  /** R1.3 / E.1 */
  id: string
  /** 原文里的审稿人标题，如 "Reviewer #1" / "审稿人2" / "Editor" */
  reviewer: string
  /** 0 = 编辑；1.. = 审稿人序号 */
  reviewerIndex: number
  /** 在该审稿人内的序号（从 1 开始） */
  number: number
  /** major / minor 等小标题（如果原文有） */
  category?: string
  /** 原文里的编号标签，如 "Comment 2:" / "(3)" */
  label: string
  /** 意见原文（逐字，已去掉编号标签） */
  text: string
}

export interface ReviewerSection {
  reviewer: string
  reviewerIndex: number
  /** 该审稿人标题后、第一条编号前的文字（常是总体评价） */
  intro: string
  commentCount: number
}

export interface ReviewerCommentSplit {
  comments: ReviewerComment[]
  sections: ReviewerSection[]
  /** 第一个审稿人标题之前的文字（如编辑来信开头） */
  preamble: string
  warnings: string[]
}

const CN_DIGITS: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10
}
const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6 }
const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 }
const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳'

function parseLooseNumber(token: string): number | null {
  const value = String(token || '')
    .trim()
    .toLowerCase()
  if (/^\d+$/.test(value)) return Number(value)
  if (value in ROMAN) return ROMAN[value]
  if (value in WORDS) return WORDS[value]
  if (/^[a-f]$/.test(value)) return value.charCodeAt(0) - 96
  if (/^[一二三四五六七八九十]+$/.test(value)) {
    if (value.length === 1) return CN_DIGITS[value]
    if (value.startsWith('十')) return 10 + (CN_DIGITS[value[1]] || 0)
    if (value.length === 2 && value.endsWith('十')) return CN_DIGITS[value[0]] * 10
    if (value.length === 3 && value[1] === '十') return CN_DIGITS[value[0]] * 10 + CN_DIGITS[value[2]]
  }
  const circled = CIRCLED.indexOf(value)
  if (circled >= 0) return circled + 1
  return null
}

const MARKDOWN_DECORATION = /^[\s>#*_]+|[\s*_]+$/g

function cleanHeaderLine(line: string): string {
  return line.replace(MARKDOWN_DECORATION, '').trim()
}

interface HeaderMatch {
  reviewer: string
  reviewerIndex: number
  /** 标题行后面同一行里跟着的正文（如 "Reviewer 1: The paper ..."） */
  rest: string
}

const REVIEWER_HEADER =
  /^(?:comments?\s+(?:from|of|by)\s+(?:the\s+)?)?(reviewer|referee)\s*(?:#|no\.?|number)?\s*[:：]?\s*(\d+|[ivx]{1,4}|one|two|three|four|five|six|[a-f])\b(?:'s)?\s*(?:\([^)]{0,60}\))?\s*(?:comments?|remarks?|report)?\s*(?:to\s+(?:the\s+)?authors?)?\s*(?:\([^)]{0,60}\))?\s*(?:[:：.\-—–]\s*)?(.*)$/i
const CN_REVIEWER_HEADER =
  /^(?:第\s*([0-9一二三四五六七八九十]+)\s*位\s*)?(审稿人|审稿专家|评审专家|评审人|外审专家|专家)\s*[#＃]?\s*([0-9一二三四五六七八九十]*)\s*(?:号)?\s*(?:的)?\s*(?:意见|评审意见|审稿意见)?\s*[:：]?\s*(.*)$/
const EDITOR_HEADER =
  /^(?:comments?\s+(?:from|of|by)\s+(?:the\s+)?)?((?:associate|handling|academic|managing|section|guest)?\s*editor(?:-in-chief)?|AE|编辑部|责任编辑|主编|编辑)(?:'s)?\s*(?:comments?|remarks?|decision|意见)?\s*(?:to\s+(?:the\s+)?authors?)?\s*[:：]?\s*(.*)$/i

function matchSectionHeader(rawLine: string): HeaderMatch | null {
  const line = cleanHeaderLine(rawLine)
  if (!line || line.length > 160) return null

  const reviewer = REVIEWER_HEADER.exec(line)
  if (reviewer) {
    const index = parseLooseNumber(reviewer[2])
    const rest = (reviewer[3] || '').trim()
    // "Reviewer 1 suggested that ..." 这类正文句子不当标题：标题后要么没有内容，要么有冒号分隔
    if (index && (!rest || /[:：]/.test(line.slice(0, line.length - rest.length)))) {
      return {
        reviewer: line.slice(0, line.length - rest.length).replace(/[\s:：.\-—–]+$/, ''),
        reviewerIndex: index,
        rest
      }
    }
  }

  const cn = CN_REVIEWER_HEADER.exec(line)
  if (cn) {
    const index = parseLooseNumber(cn[3] || cn[1] || '')
    const rest = (cn[4] || '').trim()
    const head = line.slice(0, line.length - rest.length)
    if (index && (!rest || /[:：]/.test(head))) {
      return { reviewer: head.replace(/[\s:：]+$/, ''), reviewerIndex: index, rest }
    }
  }

  const editor = EDITOR_HEADER.exec(line)
  if (editor) {
    const rest = (editor[2] || '').trim()
    const head = line.slice(0, line.length - rest.length)
    if (!rest || /[:：]/.test(head)) {
      return { reviewer: head.replace(/[\s:：]+$/, ''), reviewerIndex: 0, rest }
    }
  }
  return null
}

const CATEGORY_HEADER =
  /^(major|minor|general|specific|other|additional)\s+(comments?|issues?|concerns?|points?|revisions?|remarks?)\s*[:：]?$|^(主要|次要|重要|一般|其他|具体)(问题|意见|修改意见|建议)\s*[:：]?$/i

interface MarkerFamily {
  name: string
  pattern: RegExp
  /** 显式标签（Comment 1 / 意见1）优先于纯数字编号 */
  explicit: boolean
}

const MARKER_FAMILIES: MarkerFamily[] = [
  {
    name: 'labelled',
    pattern:
      /^\s*(?:[*_#>]+\s*)?((?:(?:major|minor)\s+)?(?:comment|point|issue|concern|question|remark|query|q|c)\s*#?\s*(?:\d+\s*[.-]\s*)?(\d+)\s*(?:[*_]+)?\s*[:：.)\-—–]?)\s*/i,
    explicit: true
  },
  {
    name: 'labelled-cn',
    pattern:
      /^\s*(?:[*_#>]+\s*)?((?:意见|问题|建议|第)\s*([0-9一二三四五六七八九十]+)\s*(?:条|点)?\s*(?:意见)?\s*[:：.、]?)\s*/,
    explicit: true
  },
  { name: 'paren', pattern: /^\s*([(（]\s*(\d+)\s*[)）])\s*/, explicit: false },
  { name: 'dot', pattern: /^\s*((\d+)\s*[.．、](?!\d))\s*/, explicit: false },
  { name: 'bracket-close', pattern: /^\s*((\d+)\s*[)）])\s*/, explicit: false },
  { name: 'square', pattern: /^\s*(\[\s*(\d+)\s*\])\s*/, explicit: false },
  { name: 'circled', pattern: new RegExp(`^\\s*(([${CIRCLED}]))\\s*`), explicit: false }
]

interface MarkerHit {
  lineIndex: number
  label: string
  number: number
  rest: string
}

function findMarkerHits(lines: string[], family: MarkerFamily): MarkerHit[] {
  const hits: MarkerHit[] = []
  let expected = 1
  lines.forEach((line, lineIndex) => {
    if (CATEGORY_HEADER.test(cleanHeaderLine(line))) {
      // 小标题后编号可以重新从 1 开始
      expected = 1
      return
    }
    const match = family.pattern.exec(line)
    if (!match) return
    const number = parseLooseNumber(match[2])
    if (number === null) return
    if (number === expected || (number === 1 && hits.length > 0)) {
      hits.push({ lineIndex, label: match[1].trim(), number, rest: line.slice(match[0].length) })
      expected = number + 1
    }
  })
  return hits
}

function pickMarkerHits(lines: string[]): MarkerHit[] {
  let best: MarkerHit[] = []
  for (const family of MARKER_FAMILIES) {
    const hits = findMarkerHits(lines, family)
    // 显式标签只要有 1 条就用；纯数字编号至少要 2 条连续才算（防止"1. 引言"之类误伤）
    if (family.explicit && hits.length >= 1) return hits
    if (!family.explicit && hits.length >= 2 && hits.length > best.length) best = hits
  }
  return best
}

function trimBlock(lines: string[]): string {
  const copy = [...lines]
  while (copy.length && !copy[0].trim()) copy.shift()
  while (copy.length && !copy[copy.length - 1].trim()) copy.pop()
  return copy.map((line) => line.replace(/\s+$/, '')).join('\n')
}

function splitParagraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean)
}

export function splitReviewerComments(input: string): ReviewerCommentSplit {
  const lines = String(input || '')
    .replace(/\r\n?/g, '\n')
    .replace(/ /g, ' ')
    .split('\n')
  const warnings: string[] = []

  // 1) 按审稿人/编辑标题分段
  const headers: Array<{ lineIndex: number; header: HeaderMatch }> = []
  lines.forEach((line, lineIndex) => {
    const header = matchSectionHeader(line)
    if (header) headers.push({ lineIndex, header })
  })

  const preambleEnd = headers.length ? headers[0].lineIndex : lines.length
  const segments: Array<{ reviewer: string; reviewerIndex: number; lines: string[] }> = []
  if (headers.length === 0) {
    segments.push({ reviewer: 'Reviewer', reviewerIndex: 1, lines })
    warnings.push('没有识别到"Reviewer 1 / 审稿人1"之类的标题，全部按一位审稿人处理。')
  } else {
    headers.forEach(({ lineIndex, header }, index) => {
      const end = index + 1 < headers.length ? headers[index + 1].lineIndex : lines.length
      const body = lines.slice(lineIndex + 1, end)
      if (header.rest) body.unshift(header.rest)
      segments.push({ reviewer: header.reviewer, reviewerIndex: header.reviewerIndex, lines: body })
    })
  }
  const preamble = headers.length ? trimBlock(lines.slice(0, preambleEnd)) : ''

  // 同一审稿人标题出现多次（如 "Reviewer 1" 出现在信头和正文）时合并
  const merged: typeof segments = []
  for (const segment of segments) {
    const existing = merged.find(
      (item) =>
        item.reviewerIndex === segment.reviewerIndex && item.reviewer.toLowerCase() === segment.reviewer.toLowerCase()
    )
    if (existing) existing.lines.push('', ...segment.lines)
    else merged.push({ ...segment, lines: [...segment.lines] })
  }

  // 2) 段内按编号拆条
  const comments: ReviewerComment[] = []
  const sections: ReviewerSection[] = []
  for (const segment of merged) {
    const hits = pickMarkerHits(segment.lines)
    const prefix = segment.reviewerIndex === 0 ? 'E' : `R${segment.reviewerIndex}`
    const sectionComments: ReviewerComment[] = []
    let intro = ''

    if (hits.length === 0) {
      const paragraphs = splitParagraphs(trimBlock(segment.lines))
      if (paragraphs.length > 0) {
        warnings.push(`${segment.reviewer}：没有识别到编号，按段落拆成 ${paragraphs.length} 条，请核对。`)
      }
      paragraphs.forEach((text, index) => {
        sectionComments.push({
          id: `${prefix}.${index + 1}`,
          reviewer: segment.reviewer,
          reviewerIndex: segment.reviewerIndex,
          number: index + 1,
          label: '',
          text
        })
      })
    } else {
      intro = trimBlock(segment.lines.slice(0, hits[0].lineIndex))
      let category: string | undefined
      let cursorCategoryLine = 0
      hits.forEach((hit, index) => {
        // 记录这一条之前最近的 major/minor 小标题
        for (let i = cursorCategoryLine; i < hit.lineIndex; i += 1) {
          const cleaned = cleanHeaderLine(segment.lines[i])
          if (CATEGORY_HEADER.test(cleaned)) category = cleaned.replace(/[:：]$/, '')
        }
        cursorCategoryLine = hit.lineIndex
        const end = index + 1 < hits.length ? hits[index + 1].lineIndex : segment.lines.length
        const bodyLines = [hit.rest, ...segment.lines.slice(hit.lineIndex + 1, end)]
        // 下一条之前的小标题行（Minor comments: 等）不属于本条
        let text = trimBlock(bodyLines)
        while (text && CATEGORY_HEADER.test(cleanHeaderLine(text.split('\n').pop() || ''))) {
          text = trimBlock(text.split('\n').slice(0, -1))
        }
        sectionComments.push({
          id: `${prefix}.${sectionComments.length + 1}`,
          reviewer: segment.reviewer,
          reviewerIndex: segment.reviewerIndex,
          number: sectionComments.length + 1,
          category,
          label: hit.label,
          text
        })
      })
    }

    const empty = sectionComments.filter((comment) => !comment.text.trim())
    if (empty.length)
      warnings.push(`${segment.reviewer}：${empty.map((c) => c.id).join('、')} 只有编号没有内容，请核对原文。`)
    comments.push(...sectionComments)
    sections.push({
      reviewer: segment.reviewer,
      reviewerIndex: segment.reviewerIndex,
      intro,
      commentCount: sectionComments.length
    })
  }

  return { comments, sections, preamble, warnings }
}

export interface ResponseChange {
  /** 改动位置：章节/段落/图表号/行号 */
  location: string
  /** 改动后的原文（可选，逐字引用稿件） */
  text?: string
}

export interface ResponseEntry {
  id: string
  response: string
  changes?: ResponseChange[]
  status?: 'addressed' | 'declined' | 'needs_author' | 'planned'
}

export interface ResponseLetterInput {
  comments: ReviewerComment[]
  sections?: ReviewerSection[]
  responses: ResponseEntry[]
  title?: string
  manuscriptTitle?: string
  manuscriptId?: string
  opening?: string
  closing?: string
  language?: 'en' | 'zh'
}

export interface ResponseCoverage {
  missing: string[]
  unknown: string[]
  empty: string[]
}

export function checkResponseCoverage(comments: ReviewerComment[], responses: ResponseEntry[]): ResponseCoverage {
  const ids = new Set(comments.map((comment) => comment.id))
  const byId = new Map(responses.map((entry) => [String(entry.id || '').trim(), entry]))
  return {
    missing: comments.filter((comment) => !byId.has(comment.id)).map((comment) => comment.id),
    unknown: [...byId.keys()].filter((id) => !ids.has(id)),
    empty: comments
      .filter((comment) => byId.has(comment.id) && !String(byId.get(comment.id)?.response || '').trim())
      .map((comment) => comment.id)
  }
}

function quoteBlock(text: string): string {
  return String(text || '')
    .split('\n')
    .map((line) => (line.trim() ? `> ${line}` : '>'))
    .join('\n')
}

const LABELS = {
  en: {
    title: 'Response to Reviewers',
    manuscript: 'Manuscript',
    manuscriptId: 'Manuscript ID',
    comment: 'Comment',
    response: 'Response',
    changes: 'Changes in the manuscript',
    noChange: 'No change to the manuscript.',
    pending: '[Response pending]',
    general: 'General remarks'
  },
  zh: {
    title: '审稿意见回复',
    manuscript: '稿件题目',
    manuscriptId: '稿件编号',
    comment: '意见',
    response: '回复',
    changes: '稿件修改',
    noChange: '稿件未作修改。',
    pending: '【待回复】',
    general: '总体意见'
  }
}

export function buildResponseLetterMarkdown(input: ResponseLetterInput): string {
  const labels = LABELS[input.language === 'zh' ? 'zh' : 'en']
  const byId = new Map(input.responses.map((entry) => [String(entry.id || '').trim(), entry]))
  const out: string[] = [`# ${input.title?.trim() || labels.title}`, '']
  if (input.manuscriptTitle?.trim()) out.push(`**${labels.manuscript}:** ${input.manuscriptTitle.trim()}`, '')
  if (input.manuscriptId?.trim()) out.push(`**${labels.manuscriptId}:** ${input.manuscriptId.trim()}`, '')
  if (input.opening?.trim()) out.push(input.opening.trim(), '')

  const order: Array<{ reviewer: string; reviewerIndex: number }> = []
  for (const comment of input.comments) {
    if (!order.some((item) => item.reviewer === comment.reviewer && item.reviewerIndex === comment.reviewerIndex)) {
      order.push({ reviewer: comment.reviewer, reviewerIndex: comment.reviewerIndex })
    }
  }

  for (const group of order) {
    out.push(`## ${group.reviewer}`, '')
    const section = input.sections?.find(
      (item) => item.reviewer === group.reviewer && item.reviewerIndex === group.reviewerIndex
    )
    if (section?.intro.trim()) {
      out.push(`**${labels.general}**`, '', quoteBlock(section.intro), '')
    }
    for (const comment of input.comments.filter(
      (item) => item.reviewer === group.reviewer && item.reviewerIndex === group.reviewerIndex
    )) {
      const entry = byId.get(comment.id)
      out.push(`### ${labels.comment} ${comment.id}`, '', quoteBlock(comment.text), '')
      out.push(`**${labels.response}:** ${entry?.response?.trim() || labels.pending}`, '')
      const changes = (entry?.changes || []).filter((change) => String(change.location || '').trim())
      if (entry) {
        if (changes.length === 0) {
          out.push(`*${labels.noChange}*`, '')
        } else {
          out.push(`**${labels.changes}:**`, '')
          for (const change of changes) {
            out.push(`- ${change.location.trim()}`)
            if (change.text?.trim()) out.push(`  "${change.text.trim().replace(/\s+/g, ' ')}"`)
          }
          out.push('')
        }
      }
    }
  }

  if (input.closing?.trim()) out.push(input.closing.trim(), '')
  return `${out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()}\n`
}
