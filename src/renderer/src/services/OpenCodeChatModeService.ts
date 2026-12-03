import { CacheService } from './CacheService'

export type OpenCodeChatMode = 'vibe' | 'plan'

const ASSISTANT_CHAT_MODE_CACHE_PREFIX = 'opencode.assistant.chat-mode'
const MODULE_CHAT_MODE_CACHE_PREFIX = 'opencode.module-chat.chat-mode'
const CHAT_MODE_CACHE_TTL = 365 * 24 * 60 * 60 * 1000

export function resolveOpenCodeAgentForChatMode(mode?: OpenCodeChatMode): string | undefined {
  return mode === 'plan' ? 'plan' : undefined
}

export function buildAssistantOpenCodeSurfaceKey(topicId: string, mode: OpenCodeChatMode): string {
  return `chat-topic:${topicId}:${mode}`
}

export function buildResearchClawOpenCodeSurfaceKey(topicId: string, mode: OpenCodeChatMode): string {
  return `researchclaw:${topicId}:${mode}`
}

export function buildModuleChatOpenCodeSurfaceKey(projectId: string, moduleType: string, scopeKey?: string): string {
  return `module-chat:${projectId}:${moduleType}:${normalizeModuleChatScopeKey(scopeKey)}`
}

export function getAssistantOpenCodeChatMode(topicId: string): OpenCodeChatMode {
  const value = CacheService.get<OpenCodeChatMode>(`${ASSISTANT_CHAT_MODE_CACHE_PREFIX}:${topicId}`)
  return value === 'plan' ? 'plan' : 'vibe'
}

export function setAssistantOpenCodeChatMode(topicId: string, mode: OpenCodeChatMode): void {
  CacheService.set(`${ASSISTANT_CHAT_MODE_CACHE_PREFIX}:${topicId}`, mode, CHAT_MODE_CACHE_TTL)
}

function normalizeModuleChatScopeKey(scopeKey?: string) {
  const normalized = String(scopeKey || '').trim()
  return normalized || 'default'
}

function buildModuleChatModeCacheKey(projectId: string, moduleType: string, scopeKey?: string) {
  return `${MODULE_CHAT_MODE_CACHE_PREFIX}:${projectId}:${moduleType}:${normalizeModuleChatScopeKey(scopeKey)}`
}

export function getModuleChatOpenCodeChatMode(
  projectId: string,
  moduleType: string,
  scopeKey?: string
): OpenCodeChatMode {
  const value = CacheService.get<OpenCodeChatMode>(buildModuleChatModeCacheKey(projectId, moduleType, scopeKey))
  return value === 'plan' ? 'plan' : 'vibe'
}

export function setModuleChatOpenCodeChatMode(
  projectId: string,
  moduleType: string,
  mode: OpenCodeChatMode,
  scopeKey?: string
): void {
  CacheService.set(buildModuleChatModeCacheKey(projectId, moduleType, scopeKey), mode, CHAT_MODE_CACHE_TTL)
}
