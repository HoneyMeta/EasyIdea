import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import type {
  Author,
  JournalSubmissionArtifactRef,
  JournalSubmissionArtifacts,
  JournalSubmissionConsoleMessage,
  JournalSubmissionPendingAction,
  JournalSubmissionPendingAskAction,
  JournalSubmissionPreflight,
  JournalSubmissionSession,
  JournalSubmissionStatus,
  Project,
  WritingItem
} from '@renderer/types/easyidea'
import type { NotesTreeNode } from '@renderer/types/note'
import { uuid } from '@renderer/utils/uuid'

import type { JournalRecord } from './journalDataService'
import {
  buildSubmissionBingQuery,
  flattenNotesTree,
  pickCorrespondingAuthor,
  pickLatestArtifact
} from './journalSubmissionUtils'

const logger = loggerService.withContext('JournalSubmissionService')

export const JOURNAL_SUBMISSION_STATUS_LABELS: Record<JournalSubmissionStatus, string> = {
  idle: '未开始',
  running: '运行中',
  paused: '已暂停',
  waiting_user: '等待人工',
  stopped: '已停止',
  completed: '已完成',
  failed: '失败'
}

export const JOURNAL_SUBMISSION_PHASE_LABELS: Record<JournalSubmissionSession['phase'], string> = {
  preflight: '预检',
  searching: '搜索官网',
  navigating: '导航投稿入口',
  login: '注册 / 登录',
  submission: '填写投稿',
  handoff: '人工接管',
  review: '最终确认',
  completed: '已完成'
}

function nowIso(): string {
  return new Date().toISOString()
}

function safeParseJson<T>(value?: string, fallback?: T): T {
  if (!value) {
    return (fallback ?? null) as T
  }

  try {
    return JSON.parse(value) as T
  } catch (error) {
    logger.warn('Failed to parse submission JSON payload', error as Error)
    return (fallback ?? null) as T
  }
}

export function buildJournalSubmissionPath(projectId: string, sessionId: string): string {
  return `/project/${projectId}/journals/submit/${sessionId}`
}

export function buildJournalSubmissionTabId(projectId: string, sessionId: string): string {
  return `project-submit:${projectId}:${sessionId}`
}

export {
  buildSubmissionBingQuery,
  buildSubmissionErrorDetail,
  flattenNotesTree,
  normalizeSubmissionErrorMessage,
  pickCorrespondingAuthor,
  pickLatestArtifact
} from './journalSubmissionUtils'

export function getSubmissionMessages(session?: JournalSubmissionSession | null): JournalSubmissionConsoleMessage[] {
  return safeParseJson<JournalSubmissionConsoleMessage[]>(session?.messagesJson, [])
}

export function getSubmissionArtifacts(session?: JournalSubmissionSession | null): JournalSubmissionArtifacts {
  return safeParseJson<JournalSubmissionArtifacts>(session?.artifactsJson, {})
}

export function getSubmissionPreflight(session?: JournalSubmissionSession | null): JournalSubmissionPreflight | null {
  return safeParseJson<JournalSubmissionPreflight | null>(session?.preflightJson, null)
}

export function getSubmissionPendingAction(
  session?: JournalSubmissionSession | null
): JournalSubmissionPendingAction | null {
  return safeParseJson<JournalSubmissionPendingAction | null>(session?.pendingActionJson, null)
}

export function createSubmissionConsoleMessage(
  type: JournalSubmissionConsoleMessage['type'],
  title: string,
  text: string,
  extra?: Partial<JournalSubmissionConsoleMessage>
): JournalSubmissionConsoleMessage {
  return {
    id: uuid(),
    type,
    title,
    text,
    createdAt: nowIso(),
    ...extra
  }
}

export async function updateSubmissionSession(sessionId: string, updates: Partial<JournalSubmissionSession>) {
  const existing = await db.journal_submission_sessions.get(sessionId)
  if (!existing) {
    throw new Error(`投稿会话不存在：${sessionId}`)
  }

  const nextSession: JournalSubmissionSession = {
    ...existing,
    ...updates,
    updatedAt: nowIso()
  }
  await db.journal_submission_sessions.put(nextSession)
  return nextSession
}

export async function appendSubmissionConsoleMessage(sessionId: string, message: JournalSubmissionConsoleMessage) {
  const session = await db.journal_submission_sessions.get(sessionId)
  if (!session) {
    throw new Error(`投稿会话不存在：${sessionId}`)
  }

  const messages = [...getSubmissionMessages(session), message]
  return updateSubmissionSession(sessionId, { messagesJson: JSON.stringify(messages) })
}

async function loadProject(projectId: string): Promise<Project> {
  const project = await db.projects.get(projectId)
  if (!project) {
    throw new Error(`项目不存在：${projectId}`)
  }
  return project
}

async function loadWritingTree(item: WritingItem | undefined, project: Project): Promise<NotesTreeNode[]> {
  const basePath = item?.filePath || `${project.dataPath}/papers/${item?.itemType || 'main'}`

  try {
    return await window.api.file.getDirectoryStructureAll(basePath)
  } catch (error) {
    logger.debug('Failed to load writing tree for preflight', { basePath, error: String(error) })
    return []
  }
}

function isPdfFile(node: NotesTreeNode): boolean {
  return node.externalPath.toLowerCase().endsWith('.pdf')
}

function isMainTexFile(node: NotesTreeNode): boolean {
  const normalized = node.externalPath.toLowerCase()
  return normalized.endsWith('/main.tex') || normalized.endsWith('\\main.tex')
}

function summarizeWarnings(warnings: string[]): string {
  if (!warnings.length) {
    return '预检完成，当前作者信息与投稿材料已基本齐全，可以开始 AI 投稿。'
  }
  return `预检完成，发现 ${warnings.length} 项需要关注：${warnings.join('；')}`
}

function buildAuthorMissingFields(author: Partial<Author> | null): string[] {
  const missing: string[] = []
  if (!author?.name) missing.push('通讯作者姓名')
  if (!author?.email) missing.push('通讯作者邮箱')
  if (!author?.affiliation) missing.push('通讯作者单位')
  if (!author?.country) missing.push('通讯作者国家')
  return missing
}

export async function createJournalSubmissionSession(
  projectId: string,
  journal: JournalRecord
): Promise<JournalSubmissionSession> {
  const sessionId = uuid()
  const runtimeInfo = await window.api.journalSubmission.prepareSession({ projectId, sessionId })
  const createdAt = nowIso()

  const session: JournalSubmissionSession = {
    id: sessionId,
    projectId,
    journalId: journal.journalId,
    journalName: journal.journal,
    status: 'idle',
    phase: 'preflight',
    createdAt,
    updatedAt: createdAt,
    messagesJson: JSON.stringify([
      createSubmissionConsoleMessage('system', '会话已创建', `已为《${journal.journal}》创建 AI 投稿会话。`)
    ]),
    preflightJson: undefined,
    artifactsJson: JSON.stringify({
      bootstrapUrl: runtimeInfo.bootstrapUrl,
      bingQuery: buildSubmissionBingQuery(journal.journal),
      authorInfoAuthorized: false,
      preflightReviewed: false
    } satisfies JournalSubmissionArtifacts),
    pendingActionJson: undefined,
    mcpServerId: runtimeInfo.mcpServerId,
    browserPartition: runtimeInfo.browserPartition,
    userDataDir: runtimeInfo.userDataDir
  }

  await db.journal_submission_sessions.put(session)
  return session
}

export async function buildPreflightAskAction(
  session: JournalSubmissionSession
): Promise<JournalSubmissionPendingAskAction | null> {
  const preflight = getSubmissionPreflight(session)
  const artifacts = getSubmissionArtifacts(session)
  if (artifacts.preflightReviewed) {
    return null
  }
  const author = artifacts.correspondingAuthor || null
  const fields: JournalSubmissionPendingAskAction['fields'] = []

  if (!artifacts.authorInfoAuthorized) {
    fields.push({
      key: 'authorInfoAuthorized',
      label: '允许 AI 使用作者信息进行投稿',
      type: 'checkbox',
      required: true,
      value: false,
      helpText: 'AI 仅会在本次投稿会话中使用你填写的作者信息，不会保存密码。'
    })
  }

  if (preflight?.missingFields.includes('通讯作者姓名')) {
    fields.push({ key: 'name', label: '通讯作者姓名', type: 'text', required: true, value: author?.name || '' })
  }
  if (preflight?.missingFields.includes('通讯作者邮箱')) {
    fields.push({ key: 'email', label: '通讯作者邮箱', type: 'email', required: true, value: author?.email || '' })
  }
  if (preflight?.missingFields.includes('通讯作者单位')) {
    fields.push({
      key: 'affiliation',
      label: '通讯作者单位',
      type: 'text',
      required: true,
      value: author?.affiliation || ''
    })
  }
  if (preflight?.missingFields.includes('通讯作者国家')) {
    fields.push({ key: 'country', label: '通讯作者国家', type: 'text', required: true, value: author?.country || '' })
  }

  if (preflight?.missingArtifacts.includes('主稿')) {
    fields.push({
      key: 'mainManuscriptPath',
      label: '主稿文件',
      type: 'file',
      required: true,
      value: artifacts.mainManuscript?.path || '',
      helpText: '优先选择最新 PDF，其次可指定 main.tex。'
    })
  }

  if (preflight?.missingArtifacts.includes('Cover Letter')) {
    fields.push({
      key: 'coverLetterPath',
      label: 'Cover Letter 文件',
      type: 'file',
      required: false,
      value: artifacts.coverLetter?.path || ''
    })
  }

  if (preflight?.missingArtifacts.includes('Supplementary')) {
    fields.push({
      key: 'supplementaryPath',
      label: 'Supplementary 文件或目录',
      type: 'file',
      required: false,
      value: artifacts.supplementaryFiles?.[0]?.path || '',
      helpText: '如果自动未找到，你也可以手动输入目录路径。'
    })
  }

  if (!fields.length) {
    return null
  }

  return {
    kind: 'ask',
    id: uuid(),
    title: '确认投稿信息',
    description: '请确认 AI 可以使用作者信息，并补齐本次投稿所需的关键信息或材料。非必填项也可以直接忽略继续。',
    fields,
    confirmText: '确认并继续',
    cancelText: '继续忽略',
    allowIgnore: true
  }
}

export async function setSubmissionPendingAction(
  sessionId: string,
  action: JournalSubmissionPendingAction,
  status: JournalSubmissionStatus = 'waiting_user'
) {
  return updateSubmissionSession(sessionId, {
    pendingActionJson: JSON.stringify(action),
    status
  })
}

export async function clearSubmissionPendingAction(sessionId: string, nextStatus: JournalSubmissionStatus = 'idle') {
  return updateSubmissionSession(sessionId, {
    pendingActionJson: undefined,
    status: nextStatus
  })
}

export async function runJournalSubmissionPreflight(sessionId: string): Promise<JournalSubmissionSession> {
  const session = await db.journal_submission_sessions.get(sessionId)
  if (!session) {
    throw new Error(`投稿会话不存在：${sessionId}`)
  }

  const project = await loadProject(session.projectId)
  const authors = await db.authors.where('projectId').equals(session.projectId).sortBy('orderIndex')
  const writingItems = await db.writing_items.where('projectId').equals(session.projectId).sortBy('orderIndex')
  const artifacts = getSubmissionArtifacts(session)

  const mainItem = writingItems.find((item) => item.itemType === 'main')
  const coverItem = writingItems.find((item) => item.itemType === 'cover_letter')
  const supplementaryItems = writingItems.filter((item) => item.itemType === 'supplementary')

  const mainTree = await loadWritingTree(mainItem, project)
  const coverTree = await loadWritingTree(coverItem, project)
  const supplementaryTrees = await Promise.all(supplementaryItems.map((item) => loadWritingTree(item, project)))

  const correspondingAuthor = pickCorrespondingAuthor(authors, artifacts.correspondingAuthor)
  const mainManuscript =
    artifacts.mainManuscript ||
    pickLatestArtifact(mainTree, isPdfFile, '主稿 PDF', 'pdf') ||
    pickLatestArtifact(mainTree, isMainTexFile, 'main.tex', 'tex')
  const coverLetter =
    artifacts.coverLetter ||
    pickLatestArtifact(coverTree, isPdfFile, 'Cover Letter PDF', 'pdf') ||
    pickLatestArtifact(coverTree, isMainTexFile, 'Cover Letter 主文件', 'tex')
  const supplementaryFiles = artifacts.supplementaryFiles?.length
    ? artifacts.supplementaryFiles
    : supplementaryTrees
        .flatMap((nodes) => flattenNotesTree(nodes))
        .filter((node) => node.type === 'file')
        .map<JournalSubmissionArtifactRef>((node) => ({
          label: 'Supplementary',
          path: node.externalPath,
          source: 'directory',
          updatedAt: node.updatedAt
        }))

  const warnings: string[] = []
  const missingFields = buildAuthorMissingFields(correspondingAuthor)
  const missingArtifacts: string[] = []

  if (!session.journalName.trim()) {
    warnings.push('期刊名称缺失')
  }
  if (!correspondingAuthor) {
    warnings.push('未找到通讯作者，后续需要用户补充作者信息')
  }
  if (missingFields.length) {
    warnings.push(`通讯作者信息不完整：${missingFields.join('、')}`)
  }
  if (!mainManuscript?.path) {
    missingArtifacts.push('主稿')
    warnings.push('未找到主稿文件')
  }
  if (!coverLetter?.path) {
    missingArtifacts.push('Cover Letter')
    warnings.push('未找到 Cover Letter，允许继续但建议补充')
  }
  if (!supplementaryFiles.length) {
    missingArtifacts.push('Supplementary')
    warnings.push('未找到 Supplementary，允许继续但建议补充')
  }

  const preflight: JournalSubmissionPreflight = {
    checkedAt: nowIso(),
    summaryText: summarizeWarnings(warnings),
    warnings,
    missingFields,
    missingArtifacts,
    correspondingAuthorId: correspondingAuthor?.id
  }

  const nextArtifacts: JournalSubmissionArtifacts = {
    ...artifacts,
    bingQuery: artifacts.bingQuery || buildSubmissionBingQuery(session.journalName),
    correspondingAuthor: correspondingAuthor || undefined,
    mainManuscript,
    coverLetter,
    supplementaryFiles
  }

  const updated = await updateSubmissionSession(sessionId, {
    phase: 'preflight',
    preflightJson: JSON.stringify(preflight),
    artifactsJson: JSON.stringify(nextArtifacts)
  })

  await appendSubmissionConsoleMessage(
    sessionId,
    createSubmissionConsoleMessage(warnings.length ? 'warning' : 'success', '预检结果', preflight.summaryText, {
      phase: 'preflight',
      detail: warnings.length ? warnings.join('\n') : '作者信息、主稿、Cover Letter 与 Supplementary 已准备就绪。'
    })
  )

  return (await db.journal_submission_sessions.get(sessionId)) || updated
}

export async function applySubmissionAskResult(
  sessionId: string,
  payload: Record<string, string | boolean | undefined>
): Promise<JournalSubmissionSession> {
  const session = await db.journal_submission_sessions.get(sessionId)
  if (!session) {
    throw new Error(`投稿会话不存在：${sessionId}`)
  }

  const artifacts = getSubmissionArtifacts(session)
  const preflight = getSubmissionPreflight(session)
  const nextAuthor: Partial<Author> = {
    ...artifacts.correspondingAuthor
  }
  const boolValue = (value: string | boolean | undefined): boolean => value === true || value === 'true'

  if (typeof payload.selectedAuthorId === 'string' && payload.selectedAuthorId.trim()) {
    const selectedAuthor = await db.authors.get(payload.selectedAuthorId.trim())
    if (selectedAuthor) {
      nextAuthor.id = selectedAuthor.id
      nextAuthor.name = selectedAuthor.name
      nextAuthor.email = selectedAuthor.email
      nextAuthor.affiliation = selectedAuthor.affiliation
      nextAuthor.country = selectedAuthor.country
    }
  }

  if (typeof payload.name === 'string') nextAuthor.name = payload.name.trim()
  if (typeof payload.email === 'string') nextAuthor.email = payload.email.trim()
  if (typeof payload.affiliation === 'string') nextAuthor.affiliation = payload.affiliation.trim()
  if (typeof payload.country === 'string') nextAuthor.country = payload.country.trim()

  const nextArtifacts: JournalSubmissionArtifacts = {
    ...artifacts,
    authorInfoAuthorized: boolValue(payload.authorInfoAuthorized) || artifacts.authorInfoAuthorized,
    preflightReviewed: true,
    correspondingAuthor: Object.keys(nextAuthor).length ? nextAuthor : artifacts.correspondingAuthor,
    mainManuscript:
      typeof payload.mainManuscriptPath === 'string' && payload.mainManuscriptPath.trim()
        ? {
            label: '主稿（用户指定）',
            path: payload.mainManuscriptPath.trim(),
            source: 'manual'
          }
        : artifacts.mainManuscript,
    coverLetter:
      typeof payload.coverLetterPath === 'string' && payload.coverLetterPath.trim()
        ? {
            label: 'Cover Letter（用户指定）',
            path: payload.coverLetterPath.trim(),
            source: 'manual'
          }
        : artifacts.coverLetter,
    supplementaryFiles:
      typeof payload.supplementaryPath === 'string' && payload.supplementaryPath.trim()
        ? [
            {
              label: 'Supplementary（用户指定）',
              path: payload.supplementaryPath.trim(),
              source: 'manual'
            }
          ]
        : artifacts.supplementaryFiles
  }

  await updateSubmissionSession(sessionId, {
    artifactsJson: JSON.stringify(nextArtifacts),
    pendingActionJson: undefined,
    status: 'idle'
  })

  const refreshed = await runJournalSubmissionPreflight(sessionId)
  await appendSubmissionConsoleMessage(
    sessionId,
    createSubmissionConsoleMessage('system', '用户已确认信息', '用户已经处理预检补充信息，可以继续投稿流程。', {
      phase: 'preflight',
      detail: preflight?.warnings?.join('\n')
    })
  )
  return refreshed
}
