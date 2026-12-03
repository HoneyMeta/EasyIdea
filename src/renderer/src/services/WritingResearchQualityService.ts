export type WritingQualitySeverity = 'info' | 'warn' | 'block'

export interface WritingQualityIssue {
  id: string
  severity: WritingQualitySeverity
  category: 'vague_language' | 'boilerplate' | 'rhythm' | 'punctuation' | 'citation_grounding'
  message: string
  count?: number
  evidence: string[]
  suggestion: string
}

export interface WritingQualityReport {
  success: true
  checkedAt: string
  metrics: WritingTextMetrics
  issues: WritingQualityIssue[]
  summary: {
    issueCount: number
    warnCount: number
    blockCount: number
  }
}

export interface WritingTextMetrics {
  characterCount: number
  wordCount: number
  sentenceCount: number
  paragraphCount: number
  meanSentenceLength: number
  sentenceLengthStdDev: number
  emDashCount: number
  semicolonCount: number
  citationCount: number
}

export interface WritingStyleProfile {
  success: true
  analyzedAt: string
  label: string
  metrics: WritingTextMetrics & {
    medianSentenceLength: number
    meanParagraphSentenceCount: number
    hedgingCount: number
    transitionCount: number
    reportingVerbCount: number
  }
  distributions: {
    sentenceLengths: number[]
    paragraphSentenceCounts: number[]
  }
  citationPatterns: {
    numericBracket: number
    authorYear: number
    latexCite: number
    footnote: number
  }
  lexicalProfile: {
    hedging: Record<string, number>
    transitions: Record<string, number>
    reportingVerbs: Record<string, number>
  }
  notes: string[]
}

const VAGUE_TERMS = [
  'significant',
  'substantial',
  'various',
  'numerous',
  'robust',
  'effective',
  'efficient',
  'novel',
  'advanced',
  'comprehensive',
  'important',
  'remarkable',
  'leverage',
  'utilize',
  'cutting-edge',
  'state-of-the-art',
  'seamless',
  '显著',
  '大量',
  '多种',
  '各种',
  '高效',
  '鲁棒',
  '先进',
  '重要',
  '创新性',
  '全面'
]

const BOILERPLATE_PATTERNS = [
  /\bin (?:today'?s|the current) (?:rapidly evolving|fast-changing) (?:world|landscape|era)\b/gi,
  /\bit is (?:important|worth noting) (?:to note )?that\b/gi,
  /\bthis paper (?:aims to|seeks to) (?:explore|investigate|address)\b/gi,
  /\bwith the rapid development of\b/gi,
  /随着.+?(?:快速|迅速)发展/g,
  /值得注意的是/g,
  /本文旨在(?:研究|探讨|解决)/g
]

const HEDGING_TERMS = [
  'may',
  'might',
  'could',
  'likely',
  'possibly',
  'potentially',
  'appears',
  'seems',
  'suggests',
  'tends',
  '可能',
  '或许',
  '倾向',
  '似乎',
  '表明'
]

const TRANSITION_TERMS = [
  'however',
  'therefore',
  'moreover',
  'furthermore',
  'in contrast',
  'nevertheless',
  'consequently',
  'meanwhile',
  '同时',
  '因此',
  '然而',
  '此外',
  '相比之下',
  '进一步'
]

const REPORTING_VERBS = [
  'show',
  'shows',
  'shown',
  'demonstrate',
  'demonstrates',
  'indicate',
  'indicates',
  'suggest',
  'suggests',
  'report',
  'reports',
  'find',
  'finds',
  '发现',
  '表明',
  '指出',
  '证明',
  '显示'
]

function normalizeText(text: string): string {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replaceAll('\u0000', '')
    .trim()
}

function splitParagraphs(text: string): string[] {
  return normalizeText(text)
    .split(/\n\s*\n+/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
}

function splitSentences(text: string): string[] {
  return normalizeText(text)
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?。！？])\s+|(?<=[。！？])/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0)
}

function countWords(text: string): number {
  const englishWords = normalizeText(text).match(/[A-Za-z]+(?:[-'][A-Za-z]+)?/g) || []
  const cjkChars = normalizeText(text).match(/[\u3400-\u9fff]/g) || []
  return englishWords.length + cjkChars.length
}

function sentenceLength(sentence: string): number {
  return Math.max(1, countWords(sentence))
}

function mean(values: number[]): number {
  if (values.length === 0) return 0
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function stdDev(values: number[]): number {
  if (values.length <= 1) return 0
  const avg = mean(values)
  const variance = mean(values.map((value) => (value - avg) ** 2))
  return Math.sqrt(variance)
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((left, right) => left - right)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

function roundMetric(value: number): number {
  return Math.round(value * 100) / 100
}

function countRegex(text: string, regex: RegExp): number {
  return (text.match(regex) || []).length
}

function countTermMap(text: string, terms: string[]): Record<string, number> {
  const result: Record<string, number> = {}
  for (const term of terms) {
    const isCjk = /[\u3400-\u9fff]/.test(term)
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const regex = isCjk ? new RegExp(escaped, 'g') : new RegExp(`\\b${escaped}\\b`, 'gi')
    const count = countRegex(text, regex)
    if (count > 0) result[term] = count
  }
  return result
}

function sampleMatches(text: string, regex: RegExp, limit = 5): string[] {
  const matches = text.match(regex) || []
  return Array.from(new Set(matches.map((match) => match.trim()).filter(Boolean))).slice(0, limit)
}

function buildTextMetrics(text: string): WritingTextMetrics {
  const normalized = normalizeText(text)
  const sentences = splitSentences(normalized)
  const sentenceLengths = sentences.map(sentenceLength)
  return {
    characterCount: normalized.length,
    wordCount: countWords(normalized),
    sentenceCount: sentences.length,
    paragraphCount: splitParagraphs(normalized).length,
    meanSentenceLength: roundMetric(mean(sentenceLengths)),
    sentenceLengthStdDev: roundMetric(stdDev(sentenceLengths)),
    emDashCount: countRegex(normalized, /—|--/g),
    semicolonCount: countRegex(normalized, /;|；/g),
    citationCount:
      countRegex(normalized, /\[[0-9,\s–-]+\]/g) +
      countRegex(normalized, /\([A-Z][A-Za-z-]+(?:\s+et\s+al\.)?,\s*(?:19|20)\d{2}\)/g) +
      countRegex(normalized, /\\cite[t|p]?\{[^}]+\}/g)
  }
}

function issueSummary(issues: WritingQualityIssue[]): WritingQualityReport['summary'] {
  return {
    issueCount: issues.length,
    warnCount: issues.filter((issue) => issue.severity === 'warn').length,
    blockCount: issues.filter((issue) => issue.severity === 'block').length
  }
}

export function checkWritingQualityPatterns(text: string): WritingQualityReport {
  const normalized = normalizeText(text)
  const metrics = buildTextMetrics(normalized)
  const issues: WritingQualityIssue[] = []
  const vagueCounts = countTermMap(normalized, VAGUE_TERMS)
  const vagueTotal = Object.values(vagueCounts).reduce((sum, value) => sum + value, 0)
  if (vagueTotal >= Math.max(5, Math.ceil(metrics.wordCount / 180))) {
    issues.push({
      id: 'high_vague_language_density',
      severity: 'warn',
      category: 'vague_language',
      message: '空泛评价词密度偏高，可能削弱可验证性。',
      count: vagueTotal,
      evidence: Object.entries(vagueCounts)
        .sort((left, right) => right[1] - left[1])
        .slice(0, 8)
        .map(([term, count]) => `${term}: ${count}`),
      suggestion: '把泛化评价替换为具体指标、实验条件、证据来源或限定范围。'
    })
  }

  const boilerplateEvidence = BOILERPLATE_PATTERNS.flatMap((pattern) => sampleMatches(normalized, pattern, 3)).slice(
    0,
    6
  )
  if (boilerplateEvidence.length > 0) {
    issues.push({
      id: 'boilerplate_openers',
      severity: 'warn',
      category: 'boilerplate',
      message: '发现套话式开头或过渡表达。',
      count: boilerplateEvidence.length,
      evidence: boilerplateEvidence,
      suggestion: '优先用研究对象、数据、问题缺口或真实发现开句。'
    })
  }

  const sentenceLengths = splitSentences(normalized).map(sentenceLength)
  const uniformWindows: string[] = []
  for (let index = 0; index <= sentenceLengths.length - 6; index += 1) {
    const window = sentenceLengths.slice(index, index + 6)
    if (mean(window) >= 14 && stdDev(window) <= 3.2) {
      uniformWindows.push(`sentences ${index + 1}-${index + 6}: ${window.join(', ')}`)
      if (uniformWindows.length >= 4) break
    }
  }
  if (uniformWindows.length > 0) {
    issues.push({
      id: 'uniform_sentence_rhythm',
      severity: 'info',
      category: 'rhythm',
      message: '连续句长过于均匀，段落节奏可能显得机械。',
      count: uniformWindows.length,
      evidence: uniformWindows,
      suggestion: '合并或拆分部分句子，让定义、证据、转折和结论承担不同句长。'
    })
  }

  const punctuationDensityBase = Math.max(1, metrics.wordCount / 1000)
  if (metrics.emDashCount / punctuationDensityBase > 8 || metrics.semicolonCount / punctuationDensityBase > 10) {
    issues.push({
      id: 'dense_dash_semicolon_usage',
      severity: 'info',
      category: 'punctuation',
      message: '破折号或分号密度偏高，可能影响正式论文语气。',
      count: metrics.emDashCount + metrics.semicolonCount,
      evidence: [`emDash=${metrics.emDashCount}`, `semicolon=${metrics.semicolonCount}`],
      suggestion: '将串联解释改为更清楚的从句、列表或独立句。'
    })
  }

  if (metrics.wordCount >= 500 && metrics.citationCount === 0) {
    issues.push({
      id: 'no_traceable_citations',
      severity: 'warn',
      category: 'citation_grounding',
      message: '长段学术文本未检测到可追溯引用标记。',
      count: 0,
      evidence: [],
      suggestion: '为关键背景、方法、数据和结论补上可回溯引用；材料不足时使用 [MATERIAL GAP] 标记。'
    })
  }

  return {
    success: true,
    checkedAt: new Date().toISOString(),
    metrics,
    issues,
    summary: issueSummary(issues)
  }
}

export function analyzeWritingStyleProfile(text: string, label = 'sample'): WritingStyleProfile {
  const normalized = normalizeText(text)
  const paragraphs = splitParagraphs(normalized)
  const sentences = splitSentences(normalized)
  const sentenceLengths = sentences.map(sentenceLength)
  const paragraphSentenceCounts = paragraphs.map((paragraph) => splitSentences(paragraph).length)
  const hedging = countTermMap(normalized, HEDGING_TERMS)
  const transitions = countTermMap(normalized, TRANSITION_TERMS)
  const reportingVerbs = countTermMap(normalized, REPORTING_VERBS)
  const metrics = buildTextMetrics(normalized)
  const notes: string[] = []

  if (metrics.sentenceCount < 5) notes.push('样本文本较短，风格画像只适合作为粗略参考。')
  if (metrics.citationCount === 0) notes.push('未检测到引用形态，无法判断作者常用引用习惯。')
  if (metrics.sentenceLengthStdDev < 4 && metrics.sentenceCount >= 8)
    notes.push('句长波动较小，后续改写可适当增加节奏变化。')

  return {
    success: true,
    analyzedAt: new Date().toISOString(),
    label,
    metrics: {
      ...metrics,
      medianSentenceLength: roundMetric(median(sentenceLengths)),
      meanParagraphSentenceCount: roundMetric(mean(paragraphSentenceCounts)),
      hedgingCount: Object.values(hedging).reduce((sum, value) => sum + value, 0),
      transitionCount: Object.values(transitions).reduce((sum, value) => sum + value, 0),
      reportingVerbCount: Object.values(reportingVerbs).reduce((sum, value) => sum + value, 0)
    },
    distributions: {
      sentenceLengths,
      paragraphSentenceCounts
    },
    citationPatterns: {
      numericBracket: countRegex(normalized, /\[[0-9,\s–-]+\]/g),
      authorYear: countRegex(normalized, /\([A-Z][A-Za-z-]+(?:\s+et\s+al\.)?,\s*(?:19|20)\d{2}\)/g),
      latexCite: countRegex(normalized, /\\cite[t|p]?\{[^}]+\}/g),
      footnote: countRegex(normalized, /\^\[[^\]]+\]|\[\^[^\]]+\]/g)
    },
    lexicalProfile: {
      hedging,
      transitions,
      reportingVerbs
    },
    notes
  }
}
