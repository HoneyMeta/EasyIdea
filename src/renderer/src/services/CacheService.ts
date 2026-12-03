/**
 * In-memory values that expire: kept for the lifetime of the window, each with its own time to
 * live. Used for remote lists and small per-topic choices that are cheap to fetch again.
 */
const entries = new Map<string, { value: unknown; expiresAt: number }>()

export const CacheService = {
  /** Keeps `value` under `key` for `ttlMs` milliseconds. */
  set<T>(key: string, value: T, ttlMs: number): void {
    entries.set(key, { value, expiresAt: Date.now() + ttlMs })
  },

  /** The value under `key`, or null when there is none or it has expired. */
  get<T>(key: string): T | null {
    const entry = entries.get(key)
    if (!entry) return null
    if (Date.now() > entry.expiresAt) {
      entries.delete(key)
      return null
    }
    return entry.value as T
  }
}
