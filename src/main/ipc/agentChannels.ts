/**
 * The AI engine side: OpenCode conversations, agents and memory, scoped skills, MCP servers,
 * the EasyIdea domain tools and Python execution.
 */
import { loggerService } from '@logger'
import { IpcChannel } from '@shared/IpcChannel'
import type { OpenCodeAgentSaveInput } from '@shared/openCodeAgents'
import type { PluginError } from '@types'

import { importDxtBundle } from '../services/DxtService'
import { easyIdeaDomainMcpService } from '../services/EasyIdeaDomainMcpService'
import { fileStorage } from '../services/FileStorage'
import mcpService from '../services/MCPService'
import { deleteCustomAgent, listAgents, saveCustomAgent } from '../services/opencode/agentRegistry'
import { openCodeHostService } from '../services/opencode/OpenCodeHostService'
import { openCodeConversationService } from '../services/OpenCodeConversationService'
import { openCodeMemoryService } from '../services/OpenCodeMemoryService'
import { pythonRuntimeService } from '../services/PythonRuntimeService'
import { pythonService } from '../services/PythonService'
import { scopedSkillService } from '../services/skills/ScopedSkillService'
import { handle, listen, relayToAllWindows, routeArgs, routeWithEvent } from './registry'

const log = loggerService.withContext('IPC')

function registerOpenCode() {
  routeWithEvent(openCodeConversationService, {
    [IpcChannel.OpenCodeConversation_EnsureSession]: 'ensureSession',
    [IpcChannel.OpenCodeConversation_ListSessions]: 'listSessions',
    [IpcChannel.OpenCodeConversation_GetSession]: 'getSession',
    [IpcChannel.OpenCodeConversation_GetSessionDiff]: 'getSessionDiff',
    [IpcChannel.OpenCodeConversation_ListMessages]: 'listMessages',
    [IpcChannel.OpenCodeConversation_ListChildSessions]: 'listChildSessions',
    [IpcChannel.OpenCodeConversation_ResolveModelLimits]: 'resolveModelLimits',
    [IpcChannel.OpenCodeConversation_UpdateSession]: 'updateSession',
    [IpcChannel.OpenCodeConversation_DeleteSession]: 'deleteSession',
    [IpcChannel.OpenCodeConversation_SetSessionArchived]: 'setSessionArchived',
    [IpcChannel.OpenCodeConversation_CompactSession]: 'compactSession',
    [IpcChannel.OpenCodeConversation_RevertSession]: 'revertSession',
    [IpcChannel.OpenCodeConversation_UnrevertSession]: 'unrevertSession',
    [IpcChannel.OpenCodeConversation_SendTurn]: 'sendTurn',
    [IpcChannel.OpenCodeConversation_SendFollowup]: 'sendFollowup',
    [IpcChannel.OpenCodeConversation_Start]: 'start',
    [IpcChannel.OpenCodeConversation_Abort]: 'abort',
    [IpcChannel.OpenCodeConversation_ReplyPermission]: 'replyPermissionRequest',
    [IpcChannel.OpenCodeConversation_ReplyQuestion]: 'replyQuestionRequest',
    [IpcChannel.OpenCodeConversation_Reset]: 'reset'
  })
  // Archive/restore/delete happen on the settings page; every window's session list must refresh.
  relayToAllWindows(IpcChannel.OpenCodeConversation_SessionArchiveChanged)

  // The engine reads agent files and dispatch guidance when it starts, so edits restart it once idle.
  const thenRestartEngine = async <T>(change: Promise<T>): Promise<T> => {
    const result = await change
    openCodeHostService.restartWhenIdle()
    return result
  }
  handle(IpcChannel.OpenCodeAgents_List, () => listAgents())
  handle(IpcChannel.OpenCodeAgents_Save, (_e, input: OpenCodeAgentSaveInput) =>
    thenRestartEngine(saveCustomAgent(input))
  )
  handle(IpcChannel.OpenCodeAgents_Delete, (_e, id: string) => thenRestartEngine(deleteCustomAgent(id)))
  handle(IpcChannel.OpenCodeAgents_GetSubagentLimit, () => openCodeHostService.getSubagentLimit())
  handle(IpcChannel.OpenCodeAgents_SetSubagentLimit, (_e, limit: number) => openCodeHostService.setSubagentLimit(limit))

  handle(IpcChannel.OpenCodeMemory_GetConfig, () => ({ success: true, data: openCodeMemoryService.getGlobalConfig() }))
  // Project memory settings live in the renderer's project record; main only normalizes them.
  const normalizedProjectConfig = (_e: unknown, payload: unknown) => ({
    success: true,
    data: openCodeMemoryService.normalizeProjectConfig(payload as never)
  })
  handle(IpcChannel.OpenCodeMemory_UpdateProjectConfig, normalizedProjectConfig)
  routeArgs(openCodeMemoryService, {
    [IpcChannel.OpenCodeMemory_UpdateConfig]: 'updateGlobalConfig',
    [IpcChannel.OpenCodeMemory_List]: 'list',
    [IpcChannel.OpenCodeMemory_Search]: 'search',
    [IpcChannel.OpenCodeMemory_Add]: 'add',
    [IpcChannel.OpenCodeMemory_Update]: 'update',
    [IpcChannel.OpenCodeMemory_Delete]: 'delete',
    [IpcChannel.OpenCodeMemory_BulkDelete]: 'bulkDelete',
    [IpcChannel.OpenCodeMemory_Pin]: 'pin',
    [IpcChannel.OpenCodeMemory_Unpin]: 'unpin',
    [IpcChannel.OpenCodeMemory_Stats]: 'stats',
    [IpcChannel.OpenCodeMemory_Profile]: 'profile',
    [IpcChannel.OpenCodeMemory_Export]: 'export',
    [IpcChannel.OpenCodeMemory_ClearAll]: 'clearAll',
    [IpcChannel.OpenCodeMemory_Health]: 'health'
  })

  listen(IpcChannel.EasyIdeaDomainMcp_Result, (_e, payload) => easyIdeaDomainMcpService.resolveRendererRequest(payload))
  handle(IpcChannel.EasyIdeaDomainMcp_SkipTool, (_e, match) => easyIdeaDomainMcpService.skipPendingTool(match || {}))

  openCodeConversationService.prewarm()
}

const asPluginError = (error: unknown): PluginError | null =>
  error && typeof error === 'object' && typeof (error as { type?: unknown }).type === 'string'
    ? (error as PluginError)
    : null

/**
 * Skill operations answer `{ success, data }` or `{ success: false, error: PluginError }`; unexpected
 * failures are reported as TRANSACTION_FAILED with the operation name.
 */
function skillOperation<R>(
  operation: string,
  run: (options: any) => Promise<R>,
  quietWhen?: (error: PluginError | null) => boolean
) {
  return async (_e: Electron.IpcMainInvokeEvent, options: unknown) => {
    try {
      return { success: true, data: await run(options) }
    } catch (thrown) {
      const known = asPluginError(thrown)
      const reason = thrown instanceof Error ? thrown : new Error(String(thrown))
      const report = quietWhen?.(known) ? log.debug.bind(log) : log.error.bind(log)
      report(`Scoped skill ${operation} failed`, { options, error: known ?? reason })
      return {
        success: false,
        error: known ?? ({ type: 'TRANSACTION_FAILED', operation, reason: reason.message } as PluginError)
      }
    }
  }
}

function registerSkills() {
  handle(
    IpcChannel.ScopedSkill_Install,
    skillOperation('scoped-skill-install', (o) => scopedSkillService.install(o))
  )
  handle(
    IpcChannel.ScopedSkill_Create,
    skillOperation('scoped-skill-create', (o) => scopedSkillService.createLocal(o))
  )
  handle(
    IpcChannel.ScopedSkill_Uninstall,
    skillOperation('scoped-skill-uninstall', async (o) => {
      await scopedSkillService.uninstall(o)
      return undefined
    })
  )
  handle(
    IpcChannel.ScopedSkill_ListInstalled,
    skillOperation('scoped-skill-list-installed', (o) => scopedSkillService.listInstalled(o))
  )
  // The built-in skill sync probes for each skill before installing it; "not found" is normal there.
  handle(
    IpcChannel.ScopedSkill_ReadContent,
    skillOperation(
      'scoped-skill-read-content',
      (o) => scopedSkillService.readContent(o),
      (error) => error?.type === 'FILE_NOT_FOUND'
    )
  )
}

function registerMcpAndPython() {
  routeArgs(mcpService, {
    [IpcChannel.Mcp_RemoveServer]: 'removeServer',
    [IpcChannel.Mcp_RestartServer]: 'restartServer',
    [IpcChannel.Mcp_StopServer]: 'stopServer',
    [IpcChannel.Mcp_ListTools]: 'listTools',
    [IpcChannel.Mcp_CallTool]: 'callTool',
    [IpcChannel.Mcp_ListPrompts]: 'listPrompts',
    [IpcChannel.Mcp_ListResources]: 'listResources',
    [IpcChannel.Mcp_GetResource]: 'getResource',
    [IpcChannel.Mcp_GetInstallInfo]: 'getInstallInfo',
    [IpcChannel.Mcp_CheckConnectivity]: 'checkMcpConnectivity',
    [IpcChannel.Mcp_AbortTool]: 'abortTool',
    [IpcChannel.Mcp_GetServerVersion]: 'getServerVersion',
    [IpcChannel.Mcp_GetServerLogs]: 'getServerLogs'
  })

  // A .dxt bundle arrives as bytes; it is unpacked from a temp file.
  handle(IpcChannel.Mcp_UploadDxt, async (event, bytes: ArrayBuffer, fileName: string) => {
    try {
      const tempPath = await fileStorage.createTempFile(event, fileName)
      await fileStorage.writeFile(event, tempPath, Buffer.from(bytes))
      return await importDxtBundle(tempPath)
    } catch (error) {
      log.error('DXT upload error:', error as Error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to upload DXT file' }
    }
  })

  handle(IpcChannel.Python_Execute, (_e, script: string, context?: Record<string, any>, timeout?: number) =>
    pythonService.executeScript(script, context, timeout)
  )
  handle(IpcChannel.PythonRuntime_GetInfo, () => pythonRuntimeService.getRuntimeInfo())
  handle(IpcChannel.PythonRuntime_RestoreBundled, () => pythonRuntimeService.restoreBundledInterpreter())
  routeWithEvent(pythonRuntimeService, {
    [IpcChannel.PythonRuntime_SelectInterpreter]: 'selectCustomInterpreter'
  })
}

export function registerAgentChannels(): void {
  registerOpenCode()
  registerSkills()
  registerMcpAndPython()
}
