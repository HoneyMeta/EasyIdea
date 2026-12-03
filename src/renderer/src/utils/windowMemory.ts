/**
 * `window.keyv`: a small key-value memory that lives as long as the window (nothing is written to
 * disk). It holds view state worth keeping across re-renders but not across restarts, such as list
 * scroll positions and the API key a provider used last.
 */
export class WindowMemory {
  private readonly values = new Map<string, any>()

  get(key: string): any {
    return this.values.get(key)
  }

  /** Stores `value`; null and undefined are ignored (the key keeps its previous value). */
  set(key: string, value: unknown): void {
    if (value === null || value === undefined) return
    this.values.set(key, value)
  }

  remove(key: string): void {
    this.values.delete(key)
  }
}
