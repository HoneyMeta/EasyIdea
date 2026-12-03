const STORAGE_PREFIX = 'easyidea:module-chat:ai-options:'

export interface ModuleChatAiOptions {
  enableReasoning: boolean
}

const DEFAULT_OPTIONS: ModuleChatAiOptions = {
  enableReasoning: false
}

function canUseLocalStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
}

function getStorageKey(projectId: string): string {
  return `${STORAGE_PREFIX}${projectId}`
}

export function loadModuleChatAiOptions(projectId: string): ModuleChatAiOptions {
  if (!projectId || !canUseLocalStorage()) {
    return DEFAULT_OPTIONS
  }

  try {
    const raw = window.localStorage.getItem(getStorageKey(projectId))
    if (!raw) {
      return DEFAULT_OPTIONS
    }

    const parsed = JSON.parse(raw) as Partial<ModuleChatAiOptions> | null
    return {
      enableReasoning: parsed?.enableReasoning === true
    }
  } catch {
    return DEFAULT_OPTIONS
  }
}

export function saveModuleChatAiOptions(projectId: string, options: ModuleChatAiOptions): void {
  if (!projectId || !canUseLocalStorage()) {
    return
  }

  try {
    window.localStorage.setItem(getStorageKey(projectId), JSON.stringify(options))
  } catch {
    // Ignore storage failures.
  }
}
