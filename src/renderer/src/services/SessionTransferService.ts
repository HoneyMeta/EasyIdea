/**
 * 会话导出/导入（科研Claw小窗 + 各模块通用AI助手共用）。
 *
 * 导出：从 OpenCode 拉取完整消息（含文本/推理/工具部分），存为自包含 JSON，用户选择保存位置。
 * 导入：开启新会话接续。超长上下文处理策略——不把全文塞进提示词（那会导致超限、甚至压缩都失败）：
 *   1) 全量转写稿落盘为 Markdown 文件（AI 可用文件工具按需查阅）；
 *   2) 提示词里只内联「有界」内容：开头元信息 + 最近片段摘录（默认 ≤ 18000 字符）+ 文件路径指引。
 *   这样无论导入的会话多大，首条消息的体积都是固定上界，永远不会触发上下文溢出。
 */
import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import type { OpenCodeMessagePart } from '@renderer/pages/project/plan-mode/openCodeMessageParts'
import { openCodeConversationBridge } from '@renderer/services/OpenCodeConversationBridge'
import { projectOpenCodeSessionMessages } from '@renderer/services/OpenCodeMessageProjectionService'
import { AssistantMessageStatus, type Message, type MessageBlock, MessageBlockStatus } from '@renderer/types/newMessage'
import { createMainTextBlock, createMessage } from '@renderer/utils/messageUtils/create'
import { mergeMessageOpenCodeParts } from '@renderer/utils/opencodeMessageParts'

const logger = loggerService.withContext('SessionTransferService')

export const SESSION_EXPORT_KIND = 'easyidea-session-export'
export const SESSION_EXPORT_VERSION = 1

/** 内联进首条消息的转写稿字符上限（约 9k token 量级，对任何常见模型都安全） */
const IMPORT_INLINE_MAX_CHARS = 18000

export interface EasyIdeaSessionExportFile {
  kind: typeof SESSION_EXPORT_KIND
  version: number
  exportedAt: string
  surface: 'research-claw' | 'module-chat'
  title: string
  workingDirectory?: string
  messages: Array<Record<string, any>>
}

function sanitizeFileName(value: string): string {
  return (
    value
      .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || '会话'
  )
}

function formatExportTimestamp(date = new Date()): string {
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`
}

/**
 * 导出会话：拉全量消息 → 用户选择保存路径 → 写 JSON。返回保存路径（取消返回 null）。
 * sessionIds：话题的会话链（原始会话 + 因目录不匹配分叉出的后继会话，按时间顺序）——
 * 传入时会依次拉取并拼接，缺任何一段都不至于让导出只剩最早的历史。
 */
export async function exportOpenCodeSessionToFile(input: {
  sessionId: string
  sessionIds?: string[]
  workingDirectory?: string
  title: string
  surface: 'research-claw' | 'module-chat'
}): Promise<string | null> {
  const payload = await collectOpenCodeSessionExport(input)
  const suggestedName = `EasyIdea会话-${sanitizeFileName(input.title)}-${formatExportTimestamp()}.json`
  const savePath = (await window.api.file.selectSavePath(suggestedName, {
    filters: [{ name: 'EasyIdea 会话', extensions: ['json'] }]
  })) as string | null
  if (!savePath) {
    return null
  }

  await window.api.file.write(savePath, JSON.stringify(payload, null, 2))
  return savePath
}

/** 拉取会话（或会话链）的全部消息，组装成与导出文件相同的结构（不落盘）。 */
export async function collectOpenCodeSessionExport(input: {
  sessionId: string
  sessionIds?: string[]
  workingDirectory?: string
  title: string
  surface: 'research-claw' | 'module-chat'
}): Promise<EasyIdeaSessionExportFile> {
  const sessionIds = (input.sessionIds?.length ? input.sessionIds : [input.sessionId]).filter(
    (value, index, list) => value && list.indexOf(value) === index
  )
  const messages: Array<Record<string, any>> = []
  for (const sessionId of sessionIds) {
    try {
      const chunk = await openCodeConversationBridge.listMessages({
        sessionId,
        workingDirectory: input.workingDirectory
      })
      if (Array.isArray(chunk)) {
        messages.push(...(chunk as Array<Record<string, any>>))
      }
    } catch (error) {
      logger.warn('Failed to list messages for export session segment', { sessionId, error })
    }
  }
  if (messages.length === 0) {
    throw new Error('该会话没有可导出的消息')
  }

  return {
    kind: SESSION_EXPORT_KIND,
    version: SESSION_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    surface: input.surface,
    title: input.title,
    workingDirectory: input.workingDirectory,
    messages
  }
}

/** 弹文件选择框读取并校验导出文件；用户取消返回 null，格式错误抛错。 */
export async function pickSessionImportFile(): Promise<EasyIdeaSessionExportFile | null> {
  const selected = (await window.api.file.select({
    properties: ['openFile'],
    filters: [{ name: 'EasyIdea 会话', extensions: ['json'] }]
  })) as Array<{ path?: string; filePath?: string }> | null
  const filePath = selected?.[0]?.path || selected?.[0]?.filePath
  if (!filePath) {
    return null
  }

  const raw = await window.api.fs.readText(filePath)
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('文件不是有效的 JSON')
  }
  const file = parsed as EasyIdeaSessionExportFile
  if (file?.kind !== SESSION_EXPORT_KIND || !Array.isArray(file.messages)) {
    throw new Error('不是 EasyIdea 导出的会话文件')
  }
  if (file.messages.length === 0) {
    throw new Error('会话文件里没有消息')
  }
  return file
}

/**
 * 内部注入内容的识别前缀（新数据已用 synthetic 标记，这些前缀用于兜住存量消息）：
 * 会话分叉时的续接上下文、导入会话时的隐藏上下文都会以独立 text part 的形式
 * 混在用户消息里，展示/导出时必须剔除。
 */
const INTERNAL_TEXT_PART_PREFIXES = [
  'The original OpenCode session for this UI conversation was not reusable',
  '【导入的历史会话·内部上下文'
]

function isInternalInjectedTextPart(part: Record<string, any>): boolean {
  if (part.synthetic === true) {
    return true
  }
  const text = typeof part.text === 'string' ? part.text.trimStart() : ''
  return INTERNAL_TEXT_PART_PREFIXES.some((prefix) => text.startsWith(prefix))
}

function extractMessageText(message: Record<string, any>): { role: string; text: string; toolLines: string[] } {
  const info = (message.info && typeof message.info === 'object' ? message.info : message) as Record<string, any>
  const role = String(info.role || 'assistant')
  const parts = Array.isArray(message.parts) ? message.parts : []
  const texts: string[] = []
  const toolLines: string[] = []
  for (const part of parts) {
    if (!part || typeof part !== 'object') continue
    if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
      if (isInternalInjectedTextPart(part)) continue
      texts.push(part.text.trim())
    } else if (part.type === 'tool') {
      const toolName = part.tool || part.name || 'tool'
      const status = part.state?.status || part.status || ''
      toolLines.push(`[工具 ${toolName}${status ? ` · ${status}` : ''}]`)
    }
  }
  if (texts.length === 0 && typeof info.content === 'string' && info.content.trim()) {
    texts.push(info.content.trim())
  }
  return { role, text: texts.join('\n'), toolLines }
}

/** 导入时落地为本地可见历史的消息条数上限（更早内容仍完整保存在转写稿文件里） */
const IMPORT_MATERIALIZE_MAX_MESSAGES = 200

/**
 * 把导出文件里的消息物化为本地话题消息，导入后历史记录与原会话同样呈现：
 * 原始消息走与实时会话相同的投影管线（projectOpenCodeSessionMessages）——
 * 工具/MCP 调用渲染为工具块、压缩显示为"已压缩上下文"标记、压缩摘要正文/内部注入
 * 上下文自动被过滤；投影出的 openCodeParts 存进消息元数据，展示层直接复用投影渲染。
 * 超长会话只物化最近 IMPORT_MATERIALIZE_MAX_MESSAGES 条并加一条截断提示；
 * 完整内容仍在转写稿文件中（AI 侧通过隐藏上下文+文件指引获取）。
 */
export function buildImportedStoreMessages(
  file: EasyIdeaSessionExportFile,
  input: { assistantId: string; topicId: string }
): Array<{ message: Message; blocks: MessageBlock[] }> {
  const records: Array<{ message: Message; blocks: MessageBlock[] }> = []

  const pushRecord = (
    role: 'user' | 'assistant',
    content: string,
    openCodeParts: OpenCodeMessagePart[],
    createdAt?: string
  ) => {
    const providerMetadata = mergeMessageOpenCodeParts(
      // 标记为导入的转写消息：展示层按此标记把它们升格进投影消息管线
      { easyidea: { importedTranscriptMessage: true } } as Message['providerMetadata'],
      openCodeParts
    )
    const base = createMessage(role, input.topicId, input.assistantId, { blocks: [], providerMetadata })
    const message: Message = {
      ...base,
      ...(createdAt ? { createdAt } : {}),
      // createMessage 给 user 的默认状态已是 SUCCESS；assistant 默认 PENDING，需改为已完成
      ...(role === 'assistant' ? { status: AssistantMessageStatus.SUCCESS } : {})
    }
    const blocks: MessageBlock[] = []
    if (content) {
      const block = createMainTextBlock(message.id, content, { status: MessageBlockStatus.SUCCESS })
      message.blocks = [block.id]
      blocks.push(block)
    }
    records.push({ message, blocks })
  }

  const projected = projectOpenCodeSessionMessages(file.messages as never[])
  const sourceMessages = projected.slice(-IMPORT_MATERIALIZE_MAX_MESSAGES)
  const truncatedCount = projected.length - sourceMessages.length
  if (truncatedCount > 0) {
    const notice = `（导入的会话较长，此处仅展示最近 ${sourceMessages.length} 条消息；更早的 ${truncatedCount} 条已完整保存在转写稿文件中，可随时让我查阅。）`
    pushRecord('assistant', notice, [{ id: 'imported-truncation-notice', type: 'text', text: notice }])
  }

  for (const message of sourceMessages) {
    pushRecord(
      message.role === 'user' ? 'user' : 'assistant',
      message.content || '',
      message.openCodeParts,
      Number.isFinite(message.timestamp) && message.timestamp > 0
        ? new Date(message.timestamp).toISOString()
        : undefined
    )
  }

  return records
}

/**
 * 模块通用 AI 助手的导入展示：把导出文件的原始消息按会话 id 落到本地 KV
 * （模块面板消息完全来自 OpenCode 会话同步，没有本地话题库可物化），
 * 同步时把这些原始消息前置拼接，走同一条投影管线渲染。
 */
const IMPORTED_RAW_MESSAGE_LIMIT = 400
const importedSessionRawKey = (sessionId: string) => `opencode-imported-session-raw:${sessionId}`

export async function persistImportedSessionRawMessages(sessionId: string, file: EasyIdeaSessionExportFile) {
  await db.settings.put({
    id: importedSessionRawKey(sessionId),
    value: file.messages.slice(-IMPORTED_RAW_MESSAGE_LIMIT)
  })
}

export async function loadImportedSessionRawMessages(sessionId: string): Promise<Array<Record<string, any>> | null> {
  try {
    const record = await db.settings.get(importedSessionRawKey(sessionId))
    return Array.isArray(record?.value) ? (record.value as Array<Record<string, any>>) : null
  } catch {
    return null
  }
}

/** 判断是否为导入转写物化出来的本地消息 */
export function isImportedTranscriptMessage(message: Pick<Message, 'providerMetadata'>): boolean {
  const metadata = message.providerMetadata as Record<string, any> | undefined
  return metadata?.easyidea?.importedTranscriptMessage === true
}

/** 把导出的消息转成可读 Markdown 转写稿 */
export function buildImportedSessionTranscript(file: EasyIdeaSessionExportFile): string {
  const lines: string[] = [
    `# 导入的历史会话：${file.title}`,
    `- 导出时间：${file.exportedAt}`,
    `- 消息数：${file.messages.length}`,
    ''
  ]
  for (const message of file.messages) {
    const { role, text, toolLines } = extractMessageText(message)
    if (!text && toolLines.length === 0) continue
    lines.push(`## ${role === 'user' ? '用户' : 'AI'}`)
    if (toolLines.length > 0) {
      lines.push(toolLines.join(' '))
    }
    if (text) {
      lines.push(text)
    }
    lines.push('')
  }
  return lines.join('\n')
}

/** 把全量转写稿落盘（优先项目工作目录下 .easyidea/imported-sessions/），失败返回 null（降级为纯内联） */
export async function writeImportedTranscriptFile(input: {
  transcript: string
  title: string
  workingDirectory?: string
}): Promise<string | null> {
  const baseDir = input.workingDirectory?.trim()
  if (!baseDir) {
    return null
  }
  const sep = baseDir.includes('\\') ? '\\' : '/'
  const dir = `${baseDir}${sep}.easyidea${sep}imported-sessions`
  const filePath = `${dir}${sep}${sanitizeFileName(input.title)}-${formatExportTimestamp()}.md`
  try {
    await window.api.file.mkdir(dir)
    await window.api.file.write(filePath, input.transcript)
    return filePath
  } catch (error) {
    logger.warn('Failed to persist imported session transcript', error as Error)
    return null
  }
}

/**
 * 生成注入首条消息的隐藏上下文（体积有界）。
 * 超限处理：转写稿超过上限时只内联「最近片段」，全文靠落盘文件 + 指引 AI 用文件工具按需读取——
 * 提示词体积恒定，不会把上下文塞爆，也就不存在"太大导致压缩失败"的问题。
 */
export function buildImportedSessionHiddenContext(input: {
  transcript: string
  transcriptFilePath?: string | null
  sourceTitle: string
  messageCount: number
  maxInlineChars?: number
}): string {
  const maxChars = input.maxInlineChars ?? IMPORT_INLINE_MAX_CHARS
  const transcript = input.transcript
  const truncated = transcript.length > maxChars
  const inline = truncated ? transcript.slice(transcript.length - maxChars) : transcript

  const lines: string[] = [
    '【导入的历史会话·内部上下文，不要原样展示给用户】',
    `本会话由用户导入的历史会话「${input.sourceTitle}」（共 ${input.messageCount} 条消息）延续而来，请自然地接续对话，不要重新自我介绍。`
  ]
  if (truncated) {
    lines.push(
      `历史较长，下面只提供最近的片段摘录（约 ${maxChars} 字符）；`,
      input.transcriptFilePath
        ? `完整转写稿已保存在：${input.transcriptFilePath} ——需要更早的细节时，用读文件/搜索工具按需查阅该文件，不要一次性读入全文。`
        : '更早的内容未内联；如用户提及早期细节而摘录中没有，如实说明并请用户补充。'
    )
  } else if (input.transcriptFilePath) {
    lines.push(`完整转写稿另存于：${input.transcriptFilePath}（可用文件工具查阅）。`)
  }
  lines.push('', '--- 历史会话转写' + (truncated ? '（最近片段）' : '') + ' ---', inline, '--- 转写结束 ---')
  return lines.join('\n')
}
