/**
 * Which window saves the persisted store.
 *
 * The main window and every secondary window (Research Claw mini window, bubble, PDF preview, reading
 * note) load the same store and rehydrate from the one `persist:easyidea` entry. redux-persist writes
 * that entry whole, from the writing window's own copy of the state, and the secondary windows hold
 * stale copies of the slices that are not mirrored between windows. When they wrote too, whichever
 * window wrote last won: an MCP server added in the main window was gone after the Claw window saved.
 *
 * So the main window is the only writer while it lives. It says so by holding a Web Lock (shared by
 * all windows of the app, released by the browser when the window goes away). Another window skips
 * its writes while the lock is held: whatever it changes in persisted slices reaches the main window
 * through the store sync, and the main window saves it.
 *
 * Without a holder (the main window was really closed, as a fullscreen window on macOS is, or its
 * renderer is reloading after a crash) a secondary window saves only the entries that changed in
 * it since it last loaded or wrote, on top of what is stored, so its changes survive and nothing it
 * never touched is replaced with its old copy.
 */
import type { WebStorage } from 'redux-persist'

const WRITER_LOCK = 'easyidea-store-writer'

/** The stored value: one serialized entry per slice (plus `_persist`). */
type Entries = Record<string, string>

function entriesOf(raw: string | null | undefined): Entries {
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Entries) : {}
  } catch {
    return {}
  }
}

const lockManager = (): LockManager | undefined =>
  typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { locks?: LockManager }).locks

let isWriter = false

/** Called once by the main window: from then on it writes the persisted store, and the others do not. */
export function claimStoreWriter(): void {
  isWriter = true
  const locks = lockManager()
  // the lock is only a sign of life for the other windows; it is held until the window goes away
  void locks?.request(WRITER_LOCK, () => new Promise<never>(() => undefined)).catch(() => undefined)
}

async function writerIsAlive(locks: LockManager): Promise<boolean> {
  try {
    const { held = [] } = await locks.query()
    return held.some((lock) => lock.name === WRITER_LOCK)
  } catch {
    return false
  }
}

/** The storage the persisted store goes through in every window (see the top of this file). */
export function createWindowStorage(base: WebStorage): WebStorage {
  // what this window last loaded or would have written, per storage key
  const seen = new Map<string, Entries>()

  return {
    async getItem(key) {
      const raw = await base.getItem(key)
      seen.set(key, entriesOf(raw))
      return raw
    },

    async setItem(key, value) {
      const locks = lockManager()
      // no Web Locks (tests, very old runtimes): every window writes, as before
      if (isWriter || !locks) return base.setItem(key, value)

      const next = entriesOf(value)
      const before = seen.get(key) ?? {}
      seen.set(key, next)
      if (await writerIsAlive(locks)) return

      const changed = Object.keys(next).filter((name) => next[name] !== before[name])
      if (changed.length === 0) return
      const stored = entriesOf(await base.getItem(key))
      for (const name of changed) stored[name] = next[name]
      return base.setItem(key, JSON.stringify(stored))
    },

    removeItem: (key) => base.removeItem(key)
  }
}
