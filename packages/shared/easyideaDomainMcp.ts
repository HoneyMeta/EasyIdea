export type EasyIdeaDomainMcpRequestKind = 'list_tools' | 'invoke_tool'

export const EASYIDEA_NO_PROJECT_ID = '-1'
export const EASYIDEA_DOMAIN_MCP_SERVER_ID = 'easyidea-domain'
export const EASYIDEA_DOMAIN_WORKING_DIRECTORY_HEADER = 'x-ei-working-directory'

/**
 * 领域工具单次调用的时限。渲染进程按这个时限停止等待并给模型返回一条明确的工具错误
 * （模型可以换路子继续），主进程的等待再多留一段余量兜底，OpenCode 客户端的时限再长于两者，
 * 保证先到达模型的总是那条说清楚原因的错误，而不是无限挂起或一句笼统的超时。
 */
export const EASYIDEA_DOMAIN_TOOL_DEFAULT_TIMEOUT_MS = 5 * 60_000
/** PDF 下载/解析、编译、出图、导出等已知耗时工具 */
export const EASYIDEA_DOMAIN_TOOL_LONG_TIMEOUT_MS = 15 * 60_000
/** terminal_exec 按模型给的 timeout 再加的余量，以及它的上限 */
const TERMINAL_EXEC_GRACE_MS = 60_000
const TERMINAL_EXEC_MAX_TIMEOUT_MS = 30 * 60_000
/** 主进程在渲染进程时限之外再等的时间 */
export const EASYIDEA_DOMAIN_MAIN_TIMEOUT_GRACE_MS = 60_000

const LONG_RUNNING_DOMAIN_TOOLS = new Set([
  'coding_generate_and_verify',
  'datahub_canvas_draw',
  'datahub_image_edit',
  'datahub_image_generate',
  'datahub_render_svg_png',
  'office_pdf_read',
  'office_pdf_transform',
  'office_pptx_export_report',
  'references_add',
  'references_download_pdf',
  'references_fetch_web_markdown',
  'references_import_corpus_commit',
  'references_import_local_pdf',
  'references_parse_pdf_with_paddleocr',
  'references_reader_generate_outline',
  'references_reader_generate_summaries',
  'references_reader_generate_translations',
  'references_reader_regenerate',
  'report_export_deck',
  'report_replace_slide',
  'report_save_ai_slides',
  'report_save_html_deck',
  'report_save_html_slide',
  'report_validate_html_deck',
  'writing_compile_latex',
  'writing_docx_ai_rate_export_report',
  'writing_docx_import_report'
])

function stripDomainToolPrefix(toolName: string): string {
  const trimmed = toolName.trim()
  const prefix = `${EASYIDEA_DOMAIN_MCP_SERVER_ID}_`
  return trimmed.startsWith(prefix) ? trimmed.slice(prefix.length) : trimmed
}

/** 渲染进程执行一次领域工具最多等多久（mcp_call_tool 转调按内层工具算） */
export function resolveEasyIdeaDomainToolTimeoutMs(toolName?: string, toolArgs?: Record<string, unknown>): number {
  let name = stripDomainToolPrefix(String(toolName || ''))
  if (name === 'mcp_call_tool') {
    const innerId = String(toolArgs?.toolId || '')
    name = stripDomainToolPrefix(innerId.includes(':') ? innerId.slice(innerId.lastIndexOf(':') + 1) : innerId)
    const innerArgs = toolArgs?.arguments
    toolArgs =
      innerArgs && typeof innerArgs === 'object' && !Array.isArray(innerArgs)
        ? (innerArgs as Record<string, unknown>)
        : {}
  }
  if (name === 'terminal_exec') {
    const requested = Number(toolArgs?.timeout)
    if (Number.isFinite(requested) && requested > 0) {
      return Math.min(
        TERMINAL_EXEC_MAX_TIMEOUT_MS,
        Math.max(EASYIDEA_DOMAIN_TOOL_DEFAULT_TIMEOUT_MS, requested + TERMINAL_EXEC_GRACE_MS)
      )
    }
    return EASYIDEA_DOMAIN_TOOL_DEFAULT_TIMEOUT_MS
  }
  return LONG_RUNNING_DOMAIN_TOOLS.has(name)
    ? EASYIDEA_DOMAIN_TOOL_LONG_TIMEOUT_MS
    : EASYIDEA_DOMAIN_TOOL_DEFAULT_TIMEOUT_MS
}

/** 主进程等渲染进程回复的时限：渲染进程时限 + 余量 */
export function resolveEasyIdeaDomainMainTimeoutMs(toolName?: string, toolArgs?: Record<string, unknown>): number {
  return resolveEasyIdeaDomainToolTimeoutMs(toolName, toolArgs) + EASYIDEA_DOMAIN_MAIN_TIMEOUT_GRACE_MS
}

/** OpenCode 侧 MCP 客户端时限（秒）：长于主进程的最长等待，只作最后兜底 */
export const EASYIDEA_DOMAIN_MCP_CLIENT_TIMEOUT_SECONDS =
  (TERMINAL_EXEC_MAX_TIMEOUT_MS + EASYIDEA_DOMAIN_MAIN_TIMEOUT_GRACE_MS * 2) / 1000

/**
 * EasyIdea 的 OpenCode 插件在每次领域工具调用的参数里附上的 OpenCode 会话 ID。领域 MCP 服务据此
 * 找到这一轮的模块/作用域，所以模块和会话不必再写进 MCP 请求头——请求头一变，OpenCode 就要重载
 * 实例、重连 MCP，切换模块或会话后的第一条消息会因此多等很久。
 */
export const EASYIDEA_DOMAIN_SESSION_ARG = '__easyidea_session'

/** 一轮对话在 EasyIdea 里的上下文：随 prompt 交给主进程登记，领域工具调用按会话 ID 取回 */
export interface EasyIdeaDomainSessionContext {
  moduleKey?: string
  projectId?: string
  surface?: string
  surfaceSessionKey?: string
  /** 当前模块不该看到的领域工具（工具名，不带 MCP 前缀）；随本轮 prompt 对模型隐藏 */
  hiddenToolNames?: string[]
}

/** OpenCode 里领域工具的完整名称（与 OpenCode 的 MCP 工具命名规则一致） */
export function toOpenCodeDomainToolKey(toolName: string) {
  return `${EASYIDEA_DOMAIN_MCP_SERVER_ID}_${toolName}`.replace(/[^a-zA-Z0-9_-]/g, '_')
}

export const EASYIDEA_GLOBAL_MCP_GROUP_IDS = [
  'project',
  'idea',
  'coding',
  'writing',
  'report',
  'datahub',
  'references',
  'authors',
  'journals',
  'skills',
  'office',
  'git',
  'system'
] as const

export type EasyIdeaGlobalMcpGroupId = (typeof EASYIDEA_GLOBAL_MCP_GROUP_IDS)[number]
export type EasyIdeaGlobalRegistryMode = 'mcp' | 'skills'
export type EasyIdeaGlobalMcpSourceType = 'builtin' | 'domain'
export type EasyIdeaGlobalMcpAvailabilityStatus = 'available' | 'unavailable'
export type EasyIdeaGlobalSkillCatalogScope = 'global' | 'project'
export type EasyIdeaGlobalSkillCatalogFormat = 'skill'
export type EasyIdeaGlobalSkillCatalogOrigin = 'builtin' | 'global' | 'project'

export type EasyIdeaGlobalMcpAvailability = {
  status: EasyIdeaGlobalMcpAvailabilityStatus
  unavailableReason?: string
}

export interface EasyIdeaGlobalMcpGroup {
  description: string
  groupId: EasyIdeaGlobalMcpGroupId
  label: string
  toolCount: number
}

export interface EasyIdeaGlobalMcpToolSummary {
  availability: EasyIdeaGlobalMcpAvailability
  description: string
  groupId: EasyIdeaGlobalMcpGroupId
  rawToolName: string
  serverId: string
  serverName: string
  sourceType: EasyIdeaGlobalMcpSourceType
  toolId: string
}

export interface EasyIdeaGlobalMcpToolDetail extends EasyIdeaGlobalMcpToolSummary {
  examples?: string[]
  parameters: Record<string, string>
}

export interface EasyIdeaGlobalSkillCatalogItem {
  active: boolean
  description: string
  format: EasyIdeaGlobalSkillCatalogFormat
  groupId: EasyIdeaGlobalMcpGroupId
  inventoryOnly: boolean
  itemId: string
  name: string
  origin: EasyIdeaGlobalSkillCatalogOrigin
  provider: string
  scope: EasyIdeaGlobalSkillCatalogScope
}

export interface EasyIdeaGlobalSkillCatalogDetail extends EasyIdeaGlobalSkillCatalogItem {
  moduleKeys?: string[]
  sourcePath?: string
  toolHints?: string[]
}

export interface EasyIdeaGlobalMcpCallToolSuccess {
  ok: true
  serverId: string
  toolId: string
  value: unknown
}

export interface EasyIdeaGlobalMcpCallToolError {
  ok: false
  reason: string
  serverId?: string
  toolId: string
}

export type EasyIdeaGlobalMcpCallToolResult = EasyIdeaGlobalMcpCallToolSuccess | EasyIdeaGlobalMcpCallToolError

export interface EasyIdeaDomainMcpExecutionRequest {
  requestId: string
  kind: EasyIdeaDomainMcpRequestKind
  moduleKey?: string
  projectId?: string
  sessionId?: string
  surface?: string
  surfaceSessionKey?: string
  toolArgs?: Record<string, unknown>
  toolName?: string
  workingDirectory?: string
}

export interface EasyIdeaDomainMcpExecutionResult {
  requestId: string
  error?: string
  payload?: unknown
  success: boolean
}
