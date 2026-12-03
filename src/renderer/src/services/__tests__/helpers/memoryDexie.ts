/**
 * A small in-memory stand-in for the parts of the EasyIdea Dexie database that the message
 * pipeline touches (`topics`, `message_blocks`, `files`). Rows are stored as structured clones,
 * as IndexedDB would, so tests can compare what was persisted with what Redux holds.
 */

type Row = { id: string } & Record<string, any>

const clone = <T>(value: T): T => (value === undefined ? value : structuredClone(value))

export class MemoryTable<T extends Row = Row> {
  readonly rows = new Map<string, T>()

  constructor(readonly name: string) {}

  async get(id: string): Promise<T | undefined> {
    return clone(this.rows.get(id))
  }

  async add(row: T): Promise<string> {
    if (this.rows.has(row.id)) throw new Error(`ConstraintError: ${this.name} ${row.id} exists`)
    this.rows.set(row.id, clone(row))
    return row.id
  }

  async put(row: T): Promise<string> {
    this.rows.set(row.id, clone(row))
    return row.id
  }

  async bulkPut(rows: T[]): Promise<void> {
    for (const row of rows) this.rows.set(row.id, clone(row))
  }

  async bulkAdd(rows: T[]): Promise<void> {
    for (const row of rows) await this.add(row)
  }

  /** Shallow merge, like Dexie's `update` with top-level keys; resolves 1 when the row existed. */
  async update(id: string, changes: Partial<T>): Promise<number> {
    const current = this.rows.get(id)
    if (!current) return 0
    this.rows.set(id, { ...current, ...clone(changes) })
    return 1
  }

  async delete(id: string): Promise<void> {
    this.rows.delete(id)
  }

  async bulkDelete(ids: string[]): Promise<void> {
    for (const id of ids) this.rows.delete(id)
  }

  async toArray(): Promise<T[]> {
    return [...this.rows.values()].map(clone)
  }

  where(field: string) {
    const matching = (accept: (value: unknown) => boolean) =>
      [...this.rows.values()].filter((row) => accept(row[field]))
    return {
      anyOf: (values: unknown[]) => ({
        toArray: async () => matching((value) => values.includes(value)).map(clone)
      }),
      equals: (wanted: unknown) => ({
        toArray: async () => matching((value) => value === wanted).map(clone),
        /** Runs `change` on the stored rows themselves, as Dexie's `modify` does. */
        modify: async (change: (row: T) => void) => {
          const hits = matching((value) => value === wanted)
          hits.forEach(change)
          return hits.length
        }
      })
    }
  }

  /** Plain snapshot of the stored rows, ordered by insertion. */
  dump(): T[] {
    return [...this.rows.values()].map(clone)
  }
}

export function createMemoryDexie() {
  const topics = new MemoryTable<{ id: string; messages: any[] }>('topics')
  const message_blocks = new MemoryTable('message_blocks')
  const files = new MemoryTable('files')
  return {
    topics,
    message_blocks,
    files,
    /** Accepts Dexie's `(mode, ...tables, scope)` signature and runs the scope. */
    transaction: async (...args: unknown[]) => {
      const scope = args[args.length - 1] as () => unknown
      return scope()
    },
    reset() {
      topics.rows.clear()
      message_blocks.rows.clear()
      files.rows.clear()
    }
  }
}

export type MemoryDexie = ReturnType<typeof createMemoryDexie>
