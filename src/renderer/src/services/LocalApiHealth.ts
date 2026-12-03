import { API_BASE_URL } from '@renderer/config/api'

const HEALTH_CHECK_SUCCESS_TTL_MS = 1000
const HEALTH_CHECK_FAILURE_TTL_MS = 3000

let lastHealthCheckResult: { ready: boolean; checkedAt: number } | null = null
let pendingHealthCheck: Promise<boolean> | null = null

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function performHealthCheck(): Promise<boolean> {
  try {
    const response = await fetch(`${API_BASE_URL}/health`, {
      method: 'GET',
      cache: 'no-store'
    })
    const ready = response.ok
    lastHealthCheckResult = { ready, checkedAt: Date.now() }
    return ready
  } catch {
    lastHealthCheckResult = { ready: false, checkedAt: Date.now() }
    return false
  } finally {
    pendingHealthCheck = null
  }
}

export async function isLocalApiReady(options?: { force?: boolean }): Promise<boolean> {
  const now = Date.now()
  if (!options?.force && lastHealthCheckResult) {
    const ttl = lastHealthCheckResult.ready ? HEALTH_CHECK_SUCCESS_TTL_MS : HEALTH_CHECK_FAILURE_TTL_MS
    if (now - lastHealthCheckResult.checkedAt < ttl) {
      return lastHealthCheckResult.ready
    }
  }

  if (!pendingHealthCheck) {
    pendingHealthCheck = performHealthCheck()
  }

  return pendingHealthCheck
}

export async function waitForLocalApiReady(options?: { timeoutMs?: number; intervalMs?: number }): Promise<boolean> {
  const timeoutMs = options?.timeoutMs ?? 8000
  const intervalMs = options?.intervalMs ?? 500
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    if (await isLocalApiReady()) {
      return true
    }

    await sleep(intervalMs)
  }

  return isLocalApiReady({ force: true })
}
