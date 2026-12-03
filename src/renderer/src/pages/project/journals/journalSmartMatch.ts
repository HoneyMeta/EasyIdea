import { db } from '@renderer/databases'
import { CrossModuleService } from '@renderer/services/CrossModuleService'

import type { JournalRecommendationCandidate } from './journalDataService'

type FileTreeNode = {
  name?: string
  type?: string
  externalPath?: string
  path?: string
  children?: FileTreeNode[]
}

export type JournalInnovationContext = {
  source: 'writing' | 'idea' | 'coding' | 'none'
  sourceLabel: string
  summary: string
  content: string
  checkedSources?: string[]
  needsUserInput?: boolean
  userPromptSuggestion?: string
}

type JournalInnovationCandidate = JournalInnovationContext & {
  score: number
}

export type JournalSearchPlan = {
  queries: string[]
  focus?: string[]
  journalHints?: string[]
}

function truncateText(value: string, maxLength = 12000): string {
  const normalized = (value || '').replace(/\s+/g, ' ').trim()
  if (normalized.length <= maxLength) return normalized
  return `${normalized.slice(0, maxLength)}...`
}

function sanitizeLatexContent(value: string): string {
  return String(value || '')
    .replace(/%.*$/gm, ' ')
    .replace(/\\(?:cite|ref|label|pageref|footnote|thanks|email|url|href)\*?(?:\[[^\]]*\])?(?:\{[^}]*\})?/g, ' ')
    .replace(/\\[a-zA-Z@]+\*?(?:\[[^\]]*\])?/g, ' ')
    .replace(/[{}]/g, ' ')
    .replace(/\$[^$]*\$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function getWritingBoilerplateScore(content: string): number {
  const patterns = [
    /\\documentclass/i,
    /\\begin\{document\}/i,
    /\\maketitle/i,
    /\\bibliographystyle/i,
    /\\bibliography/i,
    /\\author\{/i,
    /\\title\{/i,
    /\\begin\{abstract\}/i,
    /\\section\{introduction\}/i,
    /\\section\{conclusion\}/i,
    /ieeetran/i
  ]

  return patterns.reduce((count, pattern) => count + (pattern.test(content) ? 1 : 0), 0)
}

function computeWritingSignalScore(content: string): number {
  const plainText = sanitizeLatexContent(content)
  const boilerplateHits = getWritingBoilerplateScore(content)
  let score = Math.min(12, plainText.length / 350)
  if (plainText.length < 250) {
    score -= 3
  }
  if (boilerplateHits >= 4) {
    score -= 5
  }
  return score
}

function computeIdeaSignalScore(
  lines: string[],
  blockSignals?: { aggregateNodeCount: number; blockCount: number }
): number {
  const totalChars = lines.join(' ').length
  const aggregateNodeCount = blockSignals?.aggregateNodeCount || 0
  const blockCount = blockSignals?.blockCount || 0
  const blockBonus = aggregateNodeCount * 6 + Math.min(blockCount, 12) * 0.8
  return Math.min(14, lines.length * 1.2 + totalChars / 260 + blockBonus)
}

function computeCodingSignalScore(content: string): number {
  const normalized = truncateText(content, 6000)
  if (!normalized || normalized === '无代码文件' || /暂无常见代码文件/.test(normalized)) {
    return 0
  }
  return Math.min(8, normalized.length / 320)
}

function flattenFiles(nodes: FileTreeNode[]): Array<{ name: string; externalPath: string }> {
  const files: Array<{ name: string; externalPath: string }> = []

  const walk = (items: FileTreeNode[]) => {
    for (const item of items || []) {
      if ((item.type === 'file' || !item.children?.length) && (item.externalPath || item.path) && item.name) {
        files.push({
          name: item.name,
          externalPath: item.externalPath || item.path || ''
        })
      }
      if (item.children?.length) {
        walk(item.children)
      }
    }
  }

  walk(nodes)
  return files.filter((item) => Boolean(item.externalPath))
}

function pickPreferredWritingFile(files: Array<{ name: string; externalPath: string }>) {
  return (
    files.find((item) => /(^|[/\\])main\.tex$/i.test(item.externalPath)) ||
    files.find((item) => /\.tex$/i.test(item.name)) ||
    files.find((item) => /\.md$/i.test(item.name)) ||
    files.find((item) => /\.txt$/i.test(item.name)) ||
    files[0]
  )
}

function countIdeaBlocks(value: unknown): number {
  if (!Array.isArray(value)) return 0

  return value.reduce((count, block) => {
    if (!block || typeof block !== 'object') return count
    const record = block as Record<string, unknown>
    return count + 1 + countIdeaBlocks(record.children) + countIdeaBlocks(record.blocks)
  }, 0)
}

async function collectWritingContext(projectId: string): Promise<JournalInnovationCandidate | null> {
  const items = await db.writing_items.where('projectId').equals(projectId).sortBy('orderIndex')
  const target = items.find((item) => item.itemType === 'main' && item.filePath) || items.find((item) => item.filePath)
  if (!target?.filePath) {
    return null
  }

  try {
    const tree = (await window.api.file.getDirectoryStructureAll(target.filePath)) as FileTreeNode[]
    const files = flattenFiles(tree || [])
    const file = pickPreferredWritingFile(files)
    const filePath = file?.externalPath || target.filePath
    const content = await window.api.fs.readText(filePath)

    return {
      source: 'writing',
      sourceLabel: '一秒写作',
      summary: `已从一秒写作读取创新内容（${file?.name || '主文件'}）。`,
      content: truncateText(content),
      score: computeWritingSignalScore(content)
    }
  } catch {
    return null
  }
}

async function collectIdeaContext(projectId: string): Promise<JournalInnovationCandidate | null> {
  const maps = await db.idea_maps.where('projectId').equals(projectId).toArray()
  const candidates: JournalInnovationCandidate[] = []
  const readableMaps = maps.filter((item) => item.nodesJson)
  if (!readableMaps.length) {
    return null
  }

  for (const target of readableMaps) {
    try {
      const branchNodes = await CrossModuleService.ideaGetMainBranch(target.id)
      const lines: string[] = []
      const seen = new Set<string>()
      const pushLine = (labelValue?: unknown, descriptionValue?: unknown, annotationValue?: unknown) => {
        const label = String(labelValue || '').trim()
        const description = String(descriptionValue || '').trim()
        const annotation = String(annotationValue || '').trim()
        const details = [description, annotation].filter(Boolean).join('；')
        const line = details ? `${label || '未命名节点'}：${details}` : label
        const normalized = line.trim()
        if (!normalized || seen.has(normalized)) return
        seen.add(normalized)
        lines.push(normalized)
      }

      for (const node of branchNodes || []) {
        pushLine(node?.label, node?.description, node?.annotation)
      }

      const nodes = JSON.parse(target.nodesJson || '[]') as Array<any>
      const edges = JSON.parse(target.edgesJson || '[]') as Array<any>
      const nodeById = new Map(nodes.map((node) => [node.id, node]))
      const childrenMap = new Map<string, string[]>()

      for (const edge of edges) {
        if (!edge?.source || !edge?.target) continue
        const siblings = childrenMap.get(edge.source) || []
        siblings.push(edge.target)
        childrenMap.set(edge.source, siblings)
      }

      const rootId = target.mainBranchNodeId || nodes.find((node) => node?.id === 'root')?.id || nodes[0]?.id
      const queue = rootId ? [rootId] : nodes.map((node) => node.id).filter(Boolean)
      const visited = new Set<string>()
      let aggregateNodeCount = 0
      let blockCount = 0

      while (queue.length > 0 && lines.length < 80) {
        const currentId = queue.shift()!
        if (visited.has(currentId)) continue
        visited.add(currentId)

        const node = nodeById.get(currentId)
        const nodeBlockCount = countIdeaBlocks(node?.data?.blocks)
        if (nodeBlockCount > 0) {
          aggregateNodeCount += 1
          blockCount += nodeBlockCount
        }
        pushLine(node?.data?.label || node?.data?.title, node?.data?.description, node?.data?.annotation)

        for (const childId of childrenMap.get(currentId) || []) {
          if (!visited.has(childId)) {
            queue.push(childId)
          }
        }
      }

      if (lines.length === 0) {
        continue
      }

      const mapTitle = String((target as { title?: string }).title || '未命名导图').trim() || '未命名导图'
      candidates.push({
        source: 'idea',
        sourceLabel: '一秒灵感',
        summary: `已从一秒灵感「${mapTitle}」提取创新点。`,
        content: truncateText(lines.join('\n')),
        score: computeIdeaSignalScore(lines, { aggregateNodeCount, blockCount })
      })
    } catch {
      // Try the next idea map.
    }
  }

  return candidates.sort((left, right) => right.score - left.score)[0] || null
}

async function collectCodingContext(projectId: string): Promise<JournalInnovationCandidate | null> {
  const project = await db.projects.get(projectId)
  if (!project?.dataPath) {
    return null
  }

  try {
    const summary = await CrossModuleService.codingGetSummary(projectId, project.dataPath)
    const normalizedSummary = truncateText(summary, 6000)
    const score = computeCodingSignalScore(normalizedSummary)
    if (score <= 0) {
      return null
    }

    return {
      source: 'coding',
      sourceLabel: '一秒编程',
      summary: '已从一秒编程读取项目代码概要。',
      content: normalizedSummary,
      score
    }
  } catch {
    return null
  }
}

export async function collectJournalInnovationContext(projectId: string): Promise<JournalInnovationContext | null> {
  const checkedSources: string[] = []
  const candidates: JournalInnovationCandidate[] = []

  const writingContext = await collectWritingContext(projectId)
  checkedSources.push('一秒写作')
  if (writingContext && writingContext.score > 0) {
    candidates.push(writingContext)
  }

  const ideaContext = await collectIdeaContext(projectId)
  checkedSources.push('一秒灵感')
  if (ideaContext && ideaContext.score > 0) {
    candidates.push(ideaContext)
  }

  const codingContext = await collectCodingContext(projectId)
  checkedSources.push('一秒编程')
  if (codingContext && codingContext.score > 0) {
    candidates.push(codingContext)
  }

  const best = candidates.sort((left, right) => right.score - left.score)[0]
  if (best && best.score >= 3) {
    return {
      source: best.source,
      sourceLabel: best.sourceLabel,
      summary: `${best.summary} 已检查：${checkedSources.join('、')}。`,
      content: best.content,
      checkedSources
    }
  }

  return {
    source: 'none',
    sourceLabel: '未找到可用模块内容',
    summary: `已检查：${checkedSources.join('、')}，但尚未找到足够用于期刊匹配的研究内容。`,
    content: '',
    checkedSources,
    needsUserInput: true,
    userPromptSuggestion: '请补充你的研究主题、核心方法、应用场景或关键词，我再继续智能匹配期刊。'
  }
}

function normalizeRecommendationCandidate(value: any): JournalRecommendationCandidate | null {
  const journal = String(value?.journal || value?.name || value?.title || '').trim()
  if (!journal) return null

  const rawScore = value?.fitScore ?? value?.score ?? value?.matchScore ?? null
  const fitScore = typeof rawScore === 'number' && Number.isFinite(rawScore) ? rawScore : null

  return {
    journal,
    reason: typeof value?.reason === 'string' ? value.reason.trim() : undefined,
    difficulty: typeof value?.difficulty === 'string' ? value.difficulty.trim() : undefined,
    fitScore,
    evidence: Array.isArray(value?.evidence)
      ? value.evidence.map((item: unknown) => String(item || '').trim()).filter(Boolean)
      : undefined
  }
}

function parseRecommendationPayload(rawText: string): any {
  const fenced = rawText.match(/```json\s*([\s\S]*?)```/i) || rawText.match(/```\s*([\s\S]*?)```/i)
  const candidateText = (fenced?.[1] || rawText).trim()
  const objectMatch = candidateText.match(/\{[\s\S]*\}/)
  const arrayMatch = candidateText.match(/\[[\s\S]*\]/)
  const jsonText = objectMatch?.[0] || arrayMatch?.[0] || candidateText
  return JSON.parse(jsonText)
}

export function extractJournalRecommendationCandidates(rawText: string): JournalRecommendationCandidate[] {
  try {
    const payload = parseRecommendationPayload(rawText)
    const items = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.recommendations)
        ? payload.recommendations
        : Array.isArray(payload?.journals)
          ? payload.journals
          : []

    return items.map(normalizeRecommendationCandidate).filter(Boolean) as JournalRecommendationCandidate[]
  } catch {
    return []
  }
}

export function extractJournalSearchPlan(rawText: string): JournalSearchPlan | null {
  try {
    const payload = parseRecommendationPayload(rawText)
    const queries = Array.isArray(payload?.queries)
      ? payload.queries
          .map((item: unknown) => String(item || '').trim())
          .filter(Boolean)
          .slice(0, 6)
      : []

    if (queries.length === 0) {
      return null
    }

    const focus = Array.isArray(payload?.focus)
      ? payload.focus
          .map((item: unknown) => String(item || '').trim())
          .filter(Boolean)
          .slice(0, 8)
      : undefined

    const journalHints = Array.isArray(payload?.journalHints)
      ? payload.journalHints
          .map((item: unknown) => String(item || '').trim())
          .filter(Boolean)
          .slice(0, 10)
      : undefined

    return {
      queries,
      focus,
      journalHints
    }
  } catch {
    return null
  }
}
