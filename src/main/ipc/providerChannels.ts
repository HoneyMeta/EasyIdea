/**
 * Model providers and account services: Vertex AI and Copilot credentials, local OVMS, token-usage
 * analytics, the local API server, EasyIdea login sync and the privacy lock.
 */
import { loggerService } from '@logger'
import { IpcChannel } from '@shared/IpcChannel'
import type { GetApiServerStatusResult, StartApiServerStatusResult as ServerActionResult } from '@types'
import { BrowserWindow } from 'electron'

import { analyticsService } from '../services/AnalyticsService'
import { apiServerService } from '../services/ApiServerService'
import CopilotService from '../services/CopilotService'
import { easyIdeaAuthBrokerService } from '../services/EasyIdeaAuthBrokerService'
import { isOvmsSupported } from '../services/OvmsManager'
import { privacyLockService } from '../services/PrivacyLockService'
import storeSyncService from '../services/StoreSyncService'
import VertexAIService from '../services/VertexAIService'
import { windowService } from '../services/WindowService'
import { handle, routeArgs, routeWithEvent } from './registry'

const log = loggerService.withContext('IPC')

const OVMS_CHANNELS = [
  IpcChannel.Ovms_AddModel,
  IpcChannel.Ovms_StopAddModel,
  IpcChannel.Ovms_IsRunning,
  IpcChannel.Ovms_GetStatus,
  IpcChannel.Ovms_RunOVMS,
  IpcChannel.Ovms_StopOVMS
] as const

function registerCloudCredentials() {
  const vertex = VertexAIService.getInstance()
  handle(IpcChannel.VertexAI_GetAuthHeaders, (_e, params) => vertex.getAuthHeaders(params))
  handle(IpcChannel.VertexAI_GetAccessToken, (_e, params) => vertex.getAccessToken(params))

  routeWithEvent(CopilotService, {
    [IpcChannel.Copilot_GetAuthMessage]: 'getAuthMessage',
    [IpcChannel.Copilot_GetCopilotToken]: 'getCopilotToken',
    [IpcChannel.Copilot_SaveCopilotToken]: 'saveCopilotToken',
    [IpcChannel.Copilot_GetToken]: 'getToken',
    [IpcChannel.Copilot_Logout]: 'logout',
    [IpcChannel.Copilot_GetUser]: 'getUser'
  })
}

/** OVMS (Intel OpenVINO model server) exists only on Windows with an Intel CPU; elsewhere every call fails. */
async function registerOvms() {
  handle(IpcChannel.Ovms_IsSupported, () => isOvmsSupported)

  if (!isOvmsSupported) {
    for (const channel of OVMS_CHANNELS) {
      handle(channel, () => {
        throw new Error('OVMS is only supported on Windows with intel CPU.')
      })
    }
    return
  }

  const { ovmsManager } = await import('../services/OvmsManager')
  if (!ovmsManager) {
    log.error('Unexpected behavior: undefined ovmsManager, but OVMS should be supported.')
    return
  }
  handle(IpcChannel.Ovms_AddModel, (_e, modelName: string, modelId: string, modelSource: string, task: string) =>
    ovmsManager.addModel(modelName, modelId, modelSource, task)
  )
  handle(IpcChannel.Ovms_StopAddModel, () => ovmsManager.stopAddModel())
  handle(IpcChannel.Ovms_IsRunning, () => ovmsManager.initializeOvms())
  handle(IpcChannel.Ovms_GetStatus, () => ovmsManager.getOvmsStatus())
  handle(IpcChannel.Ovms_RunOVMS, () => ovmsManager.runOvms())
  handle(IpcChannel.Ovms_StopOVMS, () => ovmsManager.stopOvms())
}

/**
 * A start/stop/restart outcome as the renderer expects it (the same shape for all three): never a
 * rejection, an error text instead.
 */
async function asActionResult(action: () => Promise<void>): Promise<ServerActionResult> {
  const problem = await action().then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : 'Unknown error')
  )
  return problem === null ? { success: true } : { success: false, error: problem }
}

/** The local API server (project chat MCP tools, ResearchClaw's OpenClaw bridge). */
function registerApiServer() {
  handle(IpcChannel.ApiServer_Start, () => asActionResult(() => apiServerService.start()))
  handle(IpcChannel.ApiServer_Stop, () => asActionResult(() => apiServerService.stop()))
  handle(IpcChannel.ApiServer_Restart, () => asActionResult(() => apiServerService.restart()))
  handle(IpcChannel.ApiServer_GetStatus, async (): Promise<GetApiServerStatusResult> => {
    const config = await apiServerService.getCurrentConfig().catch(() => null)
    return { running: apiServerService.isRunning(), config }
  })
}

/** Sends to the main window as it is now (macOS may have recreated it); dropped while there is none. */
function toMainWindow(channel: IpcChannel, payload: unknown): void {
  const win = windowService.getMainWindow()
  if (!win || win.isDestroyed()) {
    log.warn('No main window to receive an EasyIdea auth message', { channel })
    return
  }
  win.webContents.send(channel, payload)
}

function registerAccountAndPrivacy() {
  // Main's own token refreshes and re-auth requests go to the main window, which owns the session.
  easyIdeaAuthBrokerService.connectRenderer({
    sendTokens: (payload) => toMainWindow(IpcChannel.EasyIdea_AuthUpdated, payload),
    requestReauth: (payload) => toMainWindow(IpcChannel.EasyIdea_ReauthRequired, payload)
  })
  handle(IpcChannel.EasyIdea_AuthSync, async (_e, payload) => {
    easyIdeaAuthBrokerService.syncAuth(payload)
  })
  handle(IpcChannel.EasyIdea_AuthClear, async () => {
    easyIdeaAuthBrokerService.clearAuth()
  })

  routeArgs(privacyLockService, {
    [IpcChannel.PrivacyLock_GetStatus]: 'getStatus',
    [IpcChannel.PrivacyLock_SetPassword]: 'setPassword',
    [IpcChannel.PrivacyLock_SetEnabled]: 'setEnabled',
    [IpcChannel.PrivacyLock_VerifyPassword]: 'verifyPassword',
    [IpcChannel.PrivacyLock_ResetPassword]: 'resetPassword'
  })
  // Force a repaint of the calling window after the lock overlay changes.
  handle(IpcChannel.PrivacyLock_RefreshWindow, (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win.isDestroyed() || event.sender.isDestroyed()) return
    event.sender.invalidate()
  })
}

export async function registerProviderChannels(): Promise<void> {
  registerCloudCredentials()
  handle(IpcChannel.Analytics_TrackTokenUsage, (event, data) => analyticsService.trackTokenUsage(event, data))
  registerAccountAndPrivacy()
  storeSyncService.registerIpcHandler()
  registerApiServer()
  await registerOvms()
}
