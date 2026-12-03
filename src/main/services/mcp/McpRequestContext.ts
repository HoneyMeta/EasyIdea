import { AsyncLocalStorage } from 'node:async_hooks'

export interface McpRequestContextValue {
  allowedServerIds?: string[]
  allowedToolIds?: string[]
  skillWorkdir?: string
  surface?: string
}

const storage = new AsyncLocalStorage<McpRequestContextValue>()

export function runWithMcpRequestContext<T>(value: McpRequestContextValue, callback: () => Promise<T>): Promise<T> {
  return storage.run(value, callback)
}

export function getMcpRequestContext(): McpRequestContextValue | undefined {
  return storage.getStore()
}

export function getMcpRequestContextKey(): string {
  const context = getMcpRequestContext()
  if (!context) {
    return 'global'
  }

  const serverKey = (context.allowedServerIds ?? []).slice().sort().join(',') || '*'
  const toolKey = (context.allowedToolIds ?? []).slice().sort().join(',') || '*'
  const workdirKey = context.skillWorkdir || '*'
  const surfaceKey = context.surface || '*'

  return `${surfaceKey}::${workdirKey}::${serverKey}::${toolKey}`
}
