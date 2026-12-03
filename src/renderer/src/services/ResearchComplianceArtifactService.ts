import { loggerService } from '@logger'
import type { NotesTreeNode } from '@renderer/types/note'
import { v4 as uuidv4 } from 'uuid'

const logger = loggerService.withContext('ResearchComplianceArtifactService')

export type RevisionResponseStatus = 'todo' | 'planned' | 'addressed' | 'declined' | 'needs_author'
export type RevisionVerificationStatus = 'not_checked' | 'pass' | 'warn' | 'block'

export interface RevisionMatrixItem {
  commentId: string
  reviewer: string
  comment: string
  actionPlan: string
  changedLocation: string
  responseStatus: RevisionResponseStatus
  verificationStatus: RevisionVerificationStatus
  notes?: string
}

export interface RevisionMatrix {
  id: string
  projectId: string
  title: string
  createdAt: string
  updatedAt: string
  items: RevisionMatrixItem[]
  validation: RevisionMatrixValidation
}

export interface RevisionMatrixValidation {
  status: 'pass' | 'warn' | 'block'
  missingRequiredCount: number
  issues: Array<{
    itemIndex: number
    field: keyof RevisionMatrixItem
    message: string
  }>
}

export interface SaveRevisionMatrixRequest {
  projectId: string
  projectDataPath: string
  matrixId?: string
  title?: string
  items?: unknown
  itemsJson?: string
}

export interface AiDisclosureChecklistRequest {
  venue?: string
  policyText?: string
  manuscriptType?: string
  aiUsage?: unknown
  accessDate?: string
}

export interface AiDisclosureChecklist {
  success: true
  checkedAt: string
  venue: string
  manuscriptType: string
  requiresPolicyVerification: boolean
  status: 'needs_policy_verification' | 'needs_attention' | 'ready_for_author_review'
  checklist: Array<{
    id: string
    label: string
    status: 'pass' | 'warn' | 'block'
    note: string
  }>
  genericDisclosureElements: string[]
  policySignals: string[]
}

export interface ComplianceValidationRequest {
  report: unknown
  reportJson?: string
  mode?: 'primary_research' | 'systematic_review' | 'evidence_synthesis' | 'other'
}

export interface ComplianceValidationResult {
  success: true
  checkedAt: string
  mode: 'primary_research' | 'systematic_review' | 'evidence_synthesis' | 'other'
  status: 'pass' | 'warn' | 'block'
  issues: Array<{
    id: string
    severity: 'warn' | 'block'
    message: string
    path?: string
  }>
  summary: {
    warnCount: number
    blockCount: number
    decisionOwner: 'user'
  }
}

function getPathSeparator(filePath: string): string {
  return filePath.includes('\\') ? '\\' : '/'
}

function joinPath(basePath: string, ...segments: string[]): string {
  const sep = getPathSeparator(basePath)
  const normalizedBase = String(basePath || '').replace(/[\\/]+$/, '')
  const normalizedSegments = segments
    .map((segment) =>
      String(segment || '')
        .replace(/[\\/]+/g, sep)
        .replace(/^[/\\]+|[/\\]+$/g, '')
    )
    .filter(Boolean)
  return normalizedSegments.length ? `${normalizedBase}${sep}${normalizedSegments.join(sep)}` : normalizedBase
}

function normalizeSpace(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
}

function parseJsonLike<T>(value: unknown, fallback: T): T {
  if (value === undefined || value === null || value === '') return fallback
  if (typeof value !== 'string') return value as T
  const trimmed = value.trim()
  if (!trimmed) return fallback
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const payload = (fenced?.[1] || trimmed).trim()
  return JSON.parse(payload) as T
}

function flattenTree(nodes: NotesTreeNode[] | undefined): NotesTreeNode[] {
  const result: NotesTreeNode[] = []
  for (const node of nodes || []) {
    result.push(node)
    if (node.children?.length) result.push(...flattenTree(node.children))
  }
  return result
}

function normalizeResponseStatus(value: unknown): RevisionResponseStatus {
  const normalized = normalizeSpace(value).toLowerCase()
  if (
    normalized === 'planned' ||
    normalized === 'addressed' ||
    normalized === 'declined' ||
    normalized === 'needs_author'
  ) {
    return normalized
  }
  if (normalized === 'done' || normalized === 'resolved' || normalized === 'complete') return 'addressed'
  if (normalized === 'reject' || normalized === 'rejected') return 'declined'
  return 'todo'
}

function normalizeVerificationStatus(value: unknown): RevisionVerificationStatus {
  const normalized = normalizeSpace(value).toLowerCase()
  if (normalized === 'pass' || normalized === 'warn' || normalized === 'block' || normalized === 'not_checked') {
    return normalized
  }
  if (normalized === 'passed' || normalized === 'ok') return 'pass'
  if (normalized === 'warning') return 'warn'
  return 'not_checked'
}

function normalizeRevisionItems(input: unknown): RevisionMatrixItem[] {
  const parsed = parseJsonLike<unknown>(input, [])
  const array = Array.isArray(parsed) ? parsed : []
  return array.map((item, index) => {
    const record = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
    const commentId = normalizeSpace(record.commentId || record.id) || `R${index + 1}`
    return {
      commentId,
      reviewer: normalizeSpace(record.reviewer) || 'reviewer',
      comment: normalizeSpace(record.comment || record.reviewerComment),
      actionPlan: normalizeSpace(record.actionPlan || record.action),
      changedLocation: normalizeSpace(record.changedLocation || record.location),
      responseStatus: normalizeResponseStatus(record.responseStatus || record.status),
      verificationStatus: normalizeVerificationStatus(record.verificationStatus || record.verification),
      notes: normalizeSpace(record.notes)
    }
  })
}

export function validateRevisionMatrixItems(items: RevisionMatrixItem[]): RevisionMatrixValidation {
  const requiredFields: Array<keyof RevisionMatrixItem> = [
    'commentId',
    'reviewer',
    'comment',
    'actionPlan',
    'changedLocation',
    'responseStatus',
    'verificationStatus'
  ]
  const issues: RevisionMatrixValidation['issues'] = []

  items.forEach((item, itemIndex) => {
    for (const field of requiredFields) {
      if (!normalizeSpace(item[field])) {
        issues.push({
          itemIndex,
          field,
          message: `${field} is required for revision traceability`
        })
      }
    }
  })

  const hasBlock = issues.some((issue) => issue.field === 'comment' || issue.field === 'actionPlan')
  return {
    status: issues.length === 0 ? 'pass' : hasBlock ? 'block' : 'warn',
    missingRequiredCount: issues.length,
    issues
  }
}

function getRevisionMatrixDir(projectDataPath: string): string {
  return joinPath(projectDataPath, 'writing', 'revision_matrices')
}

export async function saveRevisionMatrix(
  request: SaveRevisionMatrixRequest
): Promise<RevisionMatrix & { path: string }> {
  if (!request.projectId) throw new Error('projectId is required')
  if (!request.projectDataPath) throw new Error('projectDataPath is required')
  const now = new Date().toISOString()
  const matrixId = normalizeSpace(request.matrixId) || `revision_matrix_${Date.now()}_${uuidv4().slice(0, 8)}`
  const matrixDir = getRevisionMatrixDir(request.projectDataPath)
  const matrixPath = joinPath(matrixDir, `${matrixId}.json`)
  const existing = await window.api.file.readExternal(matrixPath, true).catch(() => '')
  const existingMatrix = existing ? (JSON.parse(existing) as Partial<RevisionMatrix>) : null
  const items = normalizeRevisionItems(request.items ?? request.itemsJson)
  const matrix: RevisionMatrix & { path: string } = {
    id: matrixId,
    projectId: request.projectId,
    title: normalizeSpace(request.title) || existingMatrix?.title || 'Revision traceability matrix',
    createdAt: existingMatrix?.createdAt || now,
    updatedAt: now,
    items,
    validation: validateRevisionMatrixItems(items),
    path: matrixPath
  }

  await window.api.file.mkdir(matrixDir)
  await window.api.file.write(matrixPath, JSON.stringify(matrix, null, 2))
  logger.info('Revision matrix saved', {
    matrixId,
    itemCount: items.length,
    validationStatus: matrix.validation.status
  })
  return matrix
}

export async function getRevisionMatrix(params: {
  projectDataPath: string
  matrixId?: string
}): Promise<(RevisionMatrix & { path: string }) | null> {
  if (!params.projectDataPath) throw new Error('projectDataPath is required')
  const matrixDir = getRevisionMatrixDir(params.projectDataPath)
  if (params.matrixId) {
    const matrixPath = joinPath(matrixDir, `${params.matrixId}.json`)
    const content = await window.api.file.readExternal(matrixPath, true)
    return { ...(JSON.parse(content) as RevisionMatrix), path: matrixPath }
  }

  const tree = (await window.api.file.getDirectoryStructureAll(matrixDir).catch(() => [])) as NotesTreeNode[]
  const nodes = flattenTree(tree).filter((node) => node.type === 'file' && /\.json$/i.test(node.externalPath))
  const matrices: Array<RevisionMatrix & { path: string }> = []
  for (const node of nodes) {
    try {
      matrices.push({
        ...(JSON.parse(await window.api.file.readExternal(node.externalPath, true)) as RevisionMatrix),
        path: node.externalPath
      })
    } catch (error) {
      logger.warn('Failed to read revision matrix', {
        path: node.externalPath,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }
  return (
    matrices.sort((left, right) => String(right.updatedAt || '').localeCompare(String(left.updatedAt || '')))[0] || null
  )
}

function stringifyAiUsage(aiUsage: unknown): string {
  if (aiUsage === undefined || aiUsage === null) return ''
  if (typeof aiUsage === 'string') return aiUsage
  return JSON.stringify(aiUsage)
}

function hasAny(text: string, words: string[]): boolean {
  const normalized = text.toLowerCase()
  return words.some((word) => normalized.includes(word.toLowerCase()))
}

export function buildAiDisclosureChecklist(request: AiDisclosureChecklistRequest = {}): AiDisclosureChecklist {
  const policyText = normalizeSpace(request.policyText)
  const aiUsageText = stringifyAiUsage(request.aiUsage)
  const combined = `${policyText}\n${aiUsageText}`
  const checklist: AiDisclosureChecklist['checklist'] = []
  const policySignals: string[] = []

  if (hasAny(policyText, ['not permitted', 'prohibited', '禁止', '不得使用'])) {
    policySignals.push('policy_mentions_possible_prohibition')
  }
  if (hasAny(policyText, ['disclose', 'declaration', 'acknowledg', '披露', '声明'])) {
    policySignals.push('policy_mentions_disclosure')
  }
  if (hasAny(policyText, ['author', 'authorship', '作者'])) {
    policySignals.push('policy_mentions_authorship')
  }
  if (hasAny(policyText, ['version', 'tool', 'model', '软件', '版本', '工具'])) {
    policySignals.push('policy_mentions_tool_or_version')
  }

  const requiresPolicyVerification = !policyText
  checklist.push({
    id: 'latest_policy_text',
    label: 'Has current venue policy text been provided or verified?',
    status: requiresPolicyVerification ? 'warn' : 'pass',
    note: requiresPolicyVerification
      ? '未提供最新期刊/会议政策文本，只能输出通用披露待核验清单。'
      : '已提供政策文本；本工具仅做关键词级结构检查。'
  })
  checklist.push({
    id: 'tool_and_version',
    label: 'AI tools/models and versions are named.',
    status: hasAny(combined, ['gpt', 'claude', 'gemini', 'model', 'version', '版本', '模型']) ? 'pass' : 'warn',
    note: '建议列出工具名、模型/版本、使用日期或访问日期。'
  })
  checklist.push({
    id: 'task_scope',
    label: 'AI-assisted tasks and manuscript locations are scoped.',
    status: hasAny(combined, ['polish', 'editing', 'translation', 'analysis', 'code', '润色', '翻译', '代码', '分析'])
      ? 'pass'
      : 'warn',
    note: '说明 AI 用于润色、翻译、代码、检索整理或图表辅助中的哪些环节。'
  })
  checklist.push({
    id: 'human_responsibility',
    label: 'Authors retain responsibility for accuracy and integrity.',
    status: hasAny(combined, ['responsib', 'verified', 'author', '人工核验', '作者负责', '核验']) ? 'pass' : 'warn',
    note: '声明作者已核验事实、引用、数据和最终文本。'
  })
  checklist.push({
    id: 'privacy_and_data',
    label: 'Sensitive data and unpublished material handling is addressed.',
    status: hasAny(combined, ['confidential', 'privacy', 'personal data', '隐私', '保密', '未公开']) ? 'pass' : 'warn',
    note: '如未上传敏感数据，也建议明确说明。'
  })

  const hasBlock = policySignals.includes('policy_mentions_possible_prohibition')
  const hasWarn = checklist.some((item) => item.status === 'warn')
  return {
    success: true,
    checkedAt: new Date().toISOString(),
    venue: normalizeSpace(request.venue) || 'unspecified venue',
    manuscriptType: normalizeSpace(request.manuscriptType) || 'unspecified',
    requiresPolicyVerification,
    status: requiresPolicyVerification
      ? 'needs_policy_verification'
      : hasBlock || hasWarn
        ? 'needs_attention'
        : 'ready_for_author_review',
    checklist: hasBlock
      ? [
          ...checklist,
          {
            id: 'possible_prohibition',
            label: 'Policy text may restrict AI use.',
            status: 'block',
            note: '政策文本出现禁止/不允许信号，提交前必须由用户核验原文。'
          }
        ]
      : checklist,
    genericDisclosureElements: [
      '工具/模型名称与版本',
      '使用日期或访问日期',
      '具体使用环节与稿件位置',
      '作者人工核验与责任声明',
      '数据、隐私和未公开材料处理说明'
    ],
    policySignals
  }
}

function getReportObject(request: ComplianceValidationRequest): Record<string, unknown> {
  const parsed = parseJsonLike<unknown>(request.report ?? request.reportJson, {})
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
}

function hasPath(record: Record<string, unknown>, path: string): boolean {
  let current: unknown = record
  for (const part of path.split('.')) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return false
    current = (current as Record<string, unknown>)[part]
  }
  if (Array.isArray(current)) return current.length > 0
  return normalizeSpace(current).length > 0
}

export function validateComplianceReport(request: ComplianceValidationRequest): ComplianceValidationResult {
  const mode = request.mode || 'primary_research'
  const report = getReportObject(request)
  const issues: ComplianceValidationResult['issues'] = []
  const addMissing = (path: string, severity: 'warn' | 'block', message: string) => {
    if (!hasPath(report, path)) {
      issues.push({ id: `missing_${path.replace(/\W+/g, '_')}`, severity, message, path })
    }
  }

  addMissing('aiDisclosure', 'warn', '缺少 AI 使用披露或未声明未使用。')
  addMissing('authorVerification', 'warn', '缺少作者核验责任说明。')

  if (mode === 'systematic_review' || mode === 'evidence_synthesis') {
    const severity: 'warn' | 'block' = mode === 'systematic_review' ? 'block' : 'warn'
    addMissing('review.searchStrategy', severity, '缺少检索策略。')
    addMissing('review.databases', severity, '缺少数据库/检索源列表。')
    addMissing('review.eligibilityCriteria', severity, '缺少纳入排除标准。')
    addMissing('review.screeningProcess', severity, '缺少筛选流程说明。')
    addMissing('review.extractionProcess', severity, '缺少数据提取流程。')
    addMissing('review.riskOfBias', severity, '缺少偏倚风险或质量评估说明。')
    addMissing('review.synthesisMethod', severity, '缺少综合分析方法。')
  }

  const blockCount = issues.filter((issue) => issue.severity === 'block').length
  const warnCount = issues.filter((issue) => issue.severity === 'warn').length
  return {
    success: true,
    checkedAt: new Date().toISOString(),
    mode,
    status: blockCount > 0 ? 'block' : warnCount > 0 ? 'warn' : 'pass',
    issues,
    summary: {
      warnCount,
      blockCount,
      decisionOwner: 'user'
    }
  }
}
