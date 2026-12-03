import i18n from '@renderer/i18n'
import { extractApplyPatchPaths } from '@renderer/utils/opencodeTools'
import { structuredPatch } from 'diff'

import type { OpenCodeToolMessagePart } from '../../plan-mode/openCodeMessageParts'

export interface PersistedToolOutput {
  outputPath: string
  preview: string
}

const INPUT_PATH_KEYS = [
  'filePath',
  'file_path',
  'fileName',
  'file_name',
  'path',
  'target_file',
  'file',
  'filename',
  'notebookPath',
  'notebook_path'
]

export type DiffBlock = {
  id: string
  title: string
  diff: string
}

export function asRecord(value: unknown): Record<string, any> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : undefined
}

export function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').trim()
}

function stripSystemReminderTags(text: string): string {
  return text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/giu, '')
}

export function toText(value: unknown): string {
  if (typeof value === 'string') return stripSystemReminderTags(value)
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)

  if (Array.isArray(value)) {
    return value
      .map((item) => toText(item))
      .filter(Boolean)
      .join('\n')
      .trim()
  }

  const record = asRecord(value)
  if (!record) return ''

  if (record.type === 'text' && typeof record.text === 'string') {
    return stripSystemReminderTags(record.text)
  }

  if (typeof record.text === 'string' && Object.keys(record).length <= 3) {
    return stripSystemReminderTags(record.text)
  }

  try {
    return JSON.stringify(value)
  } catch {
    return ''
  }
}

const TOOL_TRANSCRIPT_HEADER = /^\[[^\]\n]+\][^\n:：]*[:：]\s*$/u
const TOOL_TRANSCRIPT_PROMPT_PREFIXES = [
  '工具执行结果：',
  '请根据结果继续回答用户。',
  '如果所有操作已完成，直接输出总结即可，不需要再调用工具。',
  '部分工具执行失败',
  '当前仅执行了读取类工具'
]

export function stripEchoedToolTranscript(text: string): string {
  const normalized = stripSystemReminderTags(text).replace(/\r\n/g, '\n').trim()
  if (!normalized) {
    return ''
  }

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)

  const filtered = paragraphs.filter((paragraph) => {
    const [firstLine = ''] = paragraph.split('\n')
    if (TOOL_TRANSCRIPT_HEADER.test(firstLine.trim())) {
      return false
    }

    return !TOOL_TRANSCRIPT_PROMPT_PREFIXES.some((prefix) => paragraph.startsWith(prefix))
  })

  return filtered.join('\n\n').trim()
}

export function limitLines(text: string, maxLines = 80): string {
  const lines = text.split('\n')
  if (lines.length <= maxLines) {
    return text
  }
  return `${lines.slice(0, maxLines).join('\n')}\n... ${lines.length - maxLines} more lines ...`
}

const ANSI_PATTERN = /\[[0-9;?]*[ -/]*[@-~]/g

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '')
}

export function getBashCommand(part: OpenCodeToolMessagePart): string {
  const input = getToolInput(part)
  const command = typeof input.command === 'string' ? input.command : ''
  return command.trim()
}

export function getBashExitCode(part: OpenCodeToolMessagePart): number | undefined {
  const metadata = getToolMetadata(part)
  const exit = metadata?.exitCode ?? metadata?.exit
  return typeof exit === 'number' ? exit : undefined
}

export function getToolInput(part: OpenCodeToolMessagePart): Record<string, any> {
  return part.input && typeof part.input === 'object' && !Array.isArray(part.input) ? part.input : {}
}

export function getToolPath(part: OpenCodeToolMessagePart): string {
  const input = getToolInput(part)
  for (const key of INPUT_PATH_KEYS) {
    const value = input[key]
    if (typeof value === 'string' && value.trim()) {
      return normalizePath(value)
    }
  }
  return ''
}

export function getToolMetadata(part: OpenCodeToolMessagePart): Record<string, any> | undefined {
  const providerMetadata = asRecord(part.providerMetadata)
  const raw = asRecord(providerMetadata?.raw)
  const state = asRecord(raw?.state)
  return asRecord(state?.metadata)
}

export function extractPersistedOutput(part: OpenCodeToolMessagePart): PersistedToolOutput | undefined {
  const providerMetadata = asRecord(part.providerMetadata)
  const easyidea = asRecord(providerMetadata?.easyidea)
  const persisted = asRecord(easyidea?.persistedToolOutput)
  const outputPath = typeof persisted?.outputPath === 'string' ? persisted.outputPath : ''
  const preview = typeof persisted?.preview === 'string' ? persisted.preview : ''
  if (!outputPath || !preview) {
    return undefined
  }
  return { outputPath, preview }
}

export function extractLoadedPaths(part: OpenCodeToolMessagePart): string[] {
  const metadata = getToolMetadata(part)
  const loaded = Array.isArray(metadata?.loaded) ? metadata.loaded : []
  return loaded
    .filter((item): item is string => typeof item === 'string' && !!item.trim())
    .map((item) => normalizePath(item))
}

export function extractDiagnostics(part: OpenCodeToolMessagePart): string[] {
  const metadata = getToolMetadata(part)
  const diagnostics = Array.isArray(metadata?.diagnostics) ? metadata.diagnostics : []
  return diagnostics
    .map((item) => {
      const record = asRecord(item)
      if (!record) return ''
      const location = asRecord(record.range)?.start
      const line = typeof location?.line === 'number' ? location.line + 1 : undefined
      const column = typeof location?.character === 'number' ? location.character + 1 : undefined
      const prefix = line ? `[${line}${column ? `:${column}` : ''}] ` : ''
      return `${prefix}${toText(record.message)}`.trim()
    })
    .filter(Boolean)
}

function buildUnifiedDiff(filePath: string, before: string, after: string): string {
  const patch = structuredPatch(filePath, filePath, before, after, '', '', { context: 3 })
  const header = [`--- ${filePath}`, `+++ ${filePath}`]
  const hunks = patch.hunks.flatMap((hunk) => [
    `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
    ...hunk.lines
  ])
  return [...header, ...hunks].join('\n')
}

function getStringValue(record: Record<string, any>, keys: string[]): string {
  for (const key of keys) {
    if (typeof record[key] === 'string') {
      return record[key]
    }
  }
  return ''
}

function buildInputDiffBlocks(part: OpenCodeToolMessagePart): DiffBlock[] {
  const input = getToolInput(part)
  const filePath = getToolPath(part) || 'file'

  if (part.toolName === 'Edit') {
    const before = getStringValue(input, ['old_string', 'oldString'])
    const after = getStringValue(input, ['new_string', 'newString'])
    if (!before && !after) {
      return []
    }
    return [
      {
        id: `input-edit:${filePath}`,
        title: `已修改 ${filePath}`,
        diff: buildUnifiedDiff(filePath, before, after)
      }
    ]
  }

  if (part.toolName === 'MultiEdit') {
    const edits = Array.isArray(input.edits) ? input.edits : []
    return edits
      .map((item, index) => {
        const edit = asRecord(item)
        if (!edit) return undefined
        const before = getStringValue(edit, ['old_string', 'oldString'])
        const after = getStringValue(edit, ['new_string', 'newString'])
        if (!before && !after) {
          return undefined
        }
        const suffix = edits.length > 1 ? ` (${index + 1}/${edits.length})` : ''
        return {
          id: `input-multiedit:${filePath}:${index}`,
          title: `已修改 ${filePath}${suffix}`,
          diff: buildUnifiedDiff(filePath, before, after)
        }
      })
      .filter((item): item is DiffBlock => Boolean(item))
  }

  if (part.toolName === 'ApplyPatch') {
    const patchText = getStringValue(input, ['patch_text', 'patchText'])
    if (!patchText.trim()) {
      return []
    }
    const paths = extractApplyPatchPaths(patchText)
      .map((item) => normalizePath(item))
      .filter(Boolean)
    const summary = paths.length > 1 ? `${paths[0]} +${paths.length - 1}` : paths[0] || 'patch'
    return [
      {
        id: `input-patch:${summary}`,
        title: `已应用补丁 ${summary}`,
        diff: patchText
      }
    ]
  }

  return []
}

export function extractDiffBlocks(part: OpenCodeToolMessagePart): DiffBlock[] {
  const metadata = getToolMetadata(part)
  const blocks: DiffBlock[] = []
  const filediff = asRecord(metadata?.filediff)
  if (filediff && typeof filediff.before === 'string' && typeof filediff.after === 'string') {
    const filePath = normalizePath(
      toText(
        filediff.file ||
          metadata?.filepath ||
          getToolInput(part).filePath ||
          getToolInput(part).file_path ||
          getToolPath(part)
      )
    )
    if (filePath) {
      blocks.push({
        id: `filediff:${filePath}`,
        title: `${part.toolName || 'Tool'} ${filePath}`,
        diff: buildUnifiedDiff(filePath, filediff.before, filediff.after)
      })
    }
  }

  const files = Array.isArray(metadata?.files) ? metadata.files : []
  for (const item of files) {
    const record = asRecord(item)
    if (!record) continue
    const filePath = normalizePath(
      toText(record.relativePath || record.filePath || record.file || record.movePath || getToolPath(part))
    )
    const diff = typeof record.diff === 'string' ? record.diff : ''
    if (!filePath || !diff) continue

    let titlePrefix = 'Patched'
    if (record.type === 'add') titlePrefix = '已创建'
    else if (record.type === 'delete') titlePrefix = '已删除'
    else if (record.type === 'move') titlePrefix = '已移动'
    else if (part.toolName in { Edit: 1, MultiEdit: 1 }) titlePrefix = '已修改'

    blocks.push({
      id: `${record.type || 'file'}:${filePath}`,
      title: `${titlePrefix} ${filePath}`,
      diff
    })
  }

  if (blocks.length > 0) {
    return blocks
  }

  return buildInputDiffBlocks(part)
}

export type ExtractedTodoStatus = 'pending' | 'in_progress' | 'completed'

export type ExtractedTodoItem = {
  activeForm: string
  content: string
  status: ExtractedTodoStatus
}

function normalizeTodoStatus(status: string): ExtractedTodoStatus {
  return status === 'completed' || status === 'in_progress' || status === 'pending' ? status : 'pending'
}

export function extractTodoItems(part: OpenCodeToolMessagePart): ExtractedTodoItem[] {
  const input = getToolInput(part)
  const todos = Array.isArray(input.todos) ? input.todos : []
  return todos
    .map((item) => {
      const record = asRecord(item)
      if (!record) return null
      const content = toText(record.content)
      const activeForm = toText(record.activeForm || record.active_form)
      const status = normalizeTodoStatus(toText(record.status) || 'pending')
      if (!content && !activeForm) return null
      return { activeForm, content, status }
    })
    .filter((item): item is ExtractedTodoItem => !!item)
}

export function extractOutputText(part: OpenCodeToolMessagePart, maxLines = 80): string {
  return limitLines(toText(part.output || ''), maxLines)
}

export function extractErrorText(part: OpenCodeToolMessagePart): string {
  return limitLines(toText(part.error || part.output || 'Unknown tool error'), 12)
}

export function getPatchSummary(part: OpenCodeToolMessagePart): string {
  const input = getToolInput(part)
  const patchText =
    typeof input.patchText === 'string' ? input.patchText : typeof input.patch_text === 'string' ? input.patch_text : ''
  const paths = extractApplyPatchPaths(patchText)
  if (paths.length === 1) return normalizePath(paths[0])
  if (paths.length > 1) return `${normalizePath(paths[0])} +${paths.length - 1}`
  return 'Patch'
}

// EasyIdea 领域工具在 OpenCode 里叫 easyidea-domain_<tool>，投影后变成 EasyideaDomainSessionRename 这样的
// 内部名，直接显示在对话里用户看不懂：常用的换成中文说法，其余显示「模块 · 工具名」
const EASYIDEA_DOMAIN_TOOL_LABELS: Record<string, string> = {
  assistant_selection_result: '返回选择结果',
  datahub_image_edit: 'AI 改图',
  datahub_image_generate: 'AI 生图',
  datahub_image_get_quota: '查询生图额度',
  get_current_stay: '读取当前页面',
  mcp_call_tool: '调用 EasyIdea 工具',
  mcp_get_tool_details: '查看工具说明',
  mcp_list_groups: '查看工具分组',
  mcp_list_tools: '查看可用工具',
  project_create: '新建项目',
  project_list: '查看项目列表',
  project_open: '打开项目',
  project_status_get: '读取课题状态与待办',
  project_status_set: '更新课题状态',
  project_todo_add: '添加课题待办',
  project_todo_update: '更新课题待办',
  project_weekly_digest: '汇总本周进展记录',
  project_weekly_digest_save: '保存本周进展',
  references_grounded_answer: '整理带出处的答案',
  references_search_passages: '检索文献库原文',
  session_rename: '为会话命名',
  terminal_exec: '执行终端命令',
  terminal_exec_background: '后台执行命令'
}

const EASYIDEA_DOMAIN_TOOL_MODULE_LABELS: Record<string, string> = {
  authors: '作者',
  coding: '编程',
  datahub: '图表',
  docx: 'Word',
  idea: '灵感图',
  journals: '期刊',
  project: '项目',
  references: '文献',
  report: '汇报',
  skills: '技能',
  writing: '写作'
}

// The same labels outside the Chinese UI.
const EASYIDEA_DOMAIN_TOOL_LABELS_EN: Record<string, string> = {
  assistant_selection_result: 'Return the selection',
  datahub_image_edit: 'AI image edit',
  datahub_image_generate: 'AI image',
  datahub_image_get_quota: 'Check image quota',
  get_current_stay: 'Read the current page',
  mcp_call_tool: 'Call an EasyIdea tool',
  mcp_get_tool_details: 'Read tool details',
  mcp_list_groups: 'List tool groups',
  mcp_list_tools: 'List available tools',
  project_create: 'Create project',
  project_list: 'List projects',
  project_open: 'Open project',
  project_status_get: 'Read project status and todos',
  project_status_set: 'Update project status',
  project_todo_add: 'Add project todo',
  project_todo_update: 'Update project todo',
  project_weekly_digest: "Collect this week's progress",
  project_weekly_digest_save: 'Save weekly progress',
  references_grounded_answer: 'Write a cited answer',
  references_search_passages: 'Search library passages',
  session_rename: 'Name the conversation',
  terminal_exec: 'Run terminal command',
  terminal_exec_background: 'Run command in background'
}

const EASYIDEA_DOMAIN_TOOL_MODULE_LABELS_EN: Record<string, string> = {
  authors: 'Authors',
  coding: 'Coding',
  datahub: 'Charts',
  docx: 'Word',
  idea: 'Idea',
  journals: 'Journals',
  project: 'Project',
  references: 'References',
  report: 'Report',
  skills: 'Skills',
  writing: 'Writing'
}

const isChineseUi = () =>
  String(i18n.language || '')
    .toLowerCase()
    .startsWith('zh')

/** easyidea-domain_xxx / EasyideaDomainXxx → xxx（snake_case）；不是领域工具时返回空串 */
export function getEasyIdeaDomainToolBaseName(toolName: string): string {
  const name = String(toolName || '').trim()
  if (/^easyidea[-_]domain_/i.test(name)) {
    return name.replace(/^easyidea[-_]domain_/i, '')
  }
  if (/^EasyideaDomain[A-Z]/.test(name)) {
    return name
      .slice('EasyideaDomain'.length)
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .toLowerCase()
  }
  return ''
}

export function formatEasyIdeaDomainToolName(toolName: string): string | null {
  const snake = getEasyIdeaDomainToolBaseName(toolName)
  if (!snake) {
    return null
  }
  const chinese = isChineseUi()
  const labels = chinese ? EASYIDEA_DOMAIN_TOOL_LABELS : EASYIDEA_DOMAIN_TOOL_LABELS_EN
  if (labels[snake]) {
    return labels[snake]
  }
  const [moduleKey, ...rest] = snake.split('_')
  const moduleLabel = (chinese ? EASYIDEA_DOMAIN_TOOL_MODULE_LABELS : EASYIDEA_DOMAIN_TOOL_MODULE_LABELS_EN)[moduleKey]
  return moduleLabel ? `${moduleLabel} · ${rest.join(' ')}` : `EasyIdea · ${snake.replace(/_/g, ' ')}`
}

export function getToolSummary(part: OpenCodeToolMessagePart): string {
  const input = getToolInput(part)
  const filePath = getToolPath(part)

  switch (part.toolName) {
    case 'Read': {
      const offset = typeof input.offset === 'number' ? ` @${input.offset}` : ''
      const limit = typeof input.limit === 'number' ? ` limit ${input.limit}` : ''
      return `Read ${filePath || 'file'}${offset}${limit}`
    }
    case 'Write':
      return `Write ${filePath || 'file'}`
    case 'Edit':
      return `Edit ${filePath || 'file'}${input.replaceAll ? ' (replace all)' : ''}`
    case 'MultiEdit':
      return `MultiEdit ${filePath || 'file'}`
    case 'ApplyPatch':
      return `Patch ${getPatchSummary(part)}`
    case 'Grep':
      return `Grep "${toText(input.pattern)}"${input.path ? ` in ${normalizePath(toText(input.path))}` : ''}`
    case 'Glob':
      return `Glob "${toText(input.pattern)}"${input.path ? ` in ${normalizePath(toText(input.path))}` : ''}`
    case 'List':
    case 'LS':
      return `List ${normalizePath(toText(input.path || '.'))}`
    case 'CodeSearch':
    case 'LSP':
      return `${part.toolName} ${toText(input.query || input.symbol || filePath || '')}`.trim()
    case 'Search':
      return `Search ${toText(input.query || input.value || '')}`.trim()
    case 'KnowledgeSearch':
      return `Search knowledge ${toText(input.query || input.additional_context || input.value || '')}`.trim()
    case 'MemorySearch':
      return `Search memory ${toText(input.query || input.value || '')}`.trim()
    case 'WebFetch':
      return `Fetch ${toText(input.url)}`
    case 'WebSearch':
      return `Search ${toText(input.query)}`
    case 'TodoWrite': {
      const todos = extractTodoItems(part)
      return `Update todos (${todos.length})`
    }
    case 'Skill':
      return `Load skill ${toText(input.name || input.skill || input.path || '')}`.trim()
    case 'Task':
      return `Task ${toText(input.description || input.prompt || '')}`.trim()
    case 'NotebookEdit':
      return `Edit notebook ${filePath || 'notebook'}`
    case 'ExitPlanMode':
    case 'PlanExit':
      return 'Exit plan mode'
    case 'Bash':
      return `Run ${toText(input.command)}`
    case 'BashOutput':
      return `Bash output ${toText(input.bash_id || input.bashId || '')}`.trim()
    default:
      return `${formatEasyIdeaDomainToolName(part.toolName) || part.toolName || 'Tool'} ${filePath}`.trim()
  }
}
