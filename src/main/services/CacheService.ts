/**
 * Process-wide in-memory cache with a lifetime per entry. Expired entries are dropped when they
 * are next looked at.
 */
type Entry = { value: unknown; expiresAt: number }

const entries = new Map<string, Entry>()

function live(key: string): Entry | undefined {
  const entry = entries.get(key)
  if (entry && Date.now() > entry.expiresAt) {
    entries.delete(key)
    return undefined
  }
  return entry
}

export const CacheService = {
  /** Keep `value` for `ttlMs` milliseconds. */
  set<T>(key: string, value: T, ttlMs: number): void {
    entries.set(key, { value, expiresAt: Date.now() + ttlMs })
  },

  /** The value, or null when missing or expired. */
  get<T>(key: string): T | null {
    const entry = live(key)
    return entry ? (entry.value as T) : null
  },

  has(key: string): boolean {
    return live(key) !== undefined
  },

  remove(key: string): void {
    entries.delete(key)
  },

  clear(): void {
    entries.clear()
  }
}
