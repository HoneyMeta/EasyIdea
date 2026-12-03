export type ResearchClawChannelKey = 'feishu' | 'dingtalk'

export type ResearchClawConnectionStatus = 'unknown' | 'connecting' | 'connected' | 'disconnected' | 'error'

export type ResearchClawDingTalkIntegrationMode = 'stream' | 'openclaw_ai_employee'

export const DEFAULT_RESEARCH_CLAW_DINGTALK_INTEGRATION_MODE: ResearchClawDingTalkIntegrationMode = 'stream'
export const RESEARCH_CLAW_OPENCLAW_BRIDGE_PROVIDER_KEY = 'easyidea-researchclaw-bridge'
export const RESEARCH_CLAW_OPENCLAW_BRIDGE_MODEL_ID = 'researchclaw-bridge'
export const RESEARCH_CLAW_OPENCLAW_BRIDGE_PRIMARY_MODEL = `${RESEARCH_CLAW_OPENCLAW_BRIDGE_PROVIDER_KEY}/${RESEARCH_CLAW_OPENCLAW_BRIDGE_MODEL_ID}`

export type ResearchClawRemoteCommandAction =
  | 'message'
  | 'create_session'
  | 'switch_session'
  | 'reset_session'
  | 'stop_task'

export interface ResearchClawChannelConfigPayload {
  enabled?: boolean
  appId?: string
  appSecret?: string
  encryptKey?: string
  verificationToken?: string
  clientId?: string
  clientSecret?: string
  robotCode?: string
  dingtalkIntegrationMode?: ResearchClawDingTalkIntegrationMode
}

export interface ResearchClawChannelDisplayConfig {
  enabled: boolean
  bound: boolean
  connectionStatus: ResearchClawConnectionStatus
  lastError: string | null
  lastSyncTime: string | null
  dingtalkIntegrationMode?: ResearchClawDingTalkIntegrationMode
  appIdMasked?: string
  appSecretMasked?: string
  encryptKeyMasked?: string
  verificationTokenMasked?: string
  clientIdMasked?: string
  clientSecretMasked?: string
  robotCodeMasked?: string
}

export interface ResearchClawRemoteCommandPayload {
  channel: ResearchClawChannelKey
  text: string
  senderName?: string
  conversationId: string
  logicalSessionKey?: string
  logicalSessionName?: string
  action?: ResearchClawRemoteCommandAction
  requestId?: string
  awaitResponse?: boolean
  receivedAt: string
}

export interface ResearchClawRemoteCommandResultPayload {
  requestId: string
  success: boolean
  message: string
}

export interface ResearchClawRemoteQuestionStatePayload {
  channel: ResearchClawChannelKey
  conversationId: string
  logicalSessionKey: string
  logicalSessionName?: string
  pendingQuestion: {
    protocolText: string
    requestId: string
  } | null
  pendingPermission?: {
    protocolText: string
    requestId: string
  } | null
}

export interface ResearchClawLocalTaskPayload {
  text: string
  topicName?: string
  skillMode?: 'full_process_research'
  workflowMode?: 'managed_research' | 'ai_project_import'
  autoSubmit?: boolean
  projectId?: string
  projectName?: string
  projectDataPath?: string
  route?: string
  contextLabel?: string
  hiddenContext?: string
}
