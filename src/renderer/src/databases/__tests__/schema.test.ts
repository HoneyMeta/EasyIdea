import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

const recorded = vi.hoisted(() => ({ name: '', options: undefined as unknown, versions: [] as any[] }))

vi.mock('dexie', () => {
  class FakeDexie {
    constructor(name: string, options: unknown) {
      recorded.name = name
      recorded.options = options
    }
    version(version: number) {
      const entry: any = { version, stores: null, upgrade: false }
      recorded.versions.push(entry)
      const api = {
        stores: (spec: unknown) => ((entry.stores = spec), api),
        upgrade: (fn: unknown) => ((entry.upgrade = true), (entry.run = fn), api)
      }
      return api
    }
  }
  return { Dexie: FakeDexie }
})

await import('../index')

/** Runs an upgrade step on in-memory rows. */
async function upgradeRows(version: number, table: string, rows: any[]) {
  const step = recorded.versions.find((v) => v.version === version)?.run
  const tx = {
    table: (name: string) => ({
      toCollection: () => ({ modify: async (edit: (row: any) => void) => name === table && rows.forEach(edit) })
    })
  }
  await step(tx)
  return rows
}

describe('Dexie schema', () => {
  const expected = JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'dexie-schema.json'), 'utf8'))

  it('opens the EasyIdea database with strict durability', () => {
    expect([recorded.name, recorded.options]).toEqual([expected.name, expected.options])
  })

  it('declares versions 13 to 23 exactly as before', () => {
    const shape = (versions: any[]) => versions.map(({ version, stores, upgrade }) => ({ version, stores, upgrade }))
    expect(shape(recorded.versions)).toEqual(shape(expected.versions.filter((v: any) => v.version >= 13)))
  })

  it('fills in fields of stored rows when upgrading', async () => {
    expect(
      await upgradeRows(16, 'datahub_items', [
        { diagramXmlPath: 'a' },
        { previewSvgPath: 'b' },
        {},
        { editorType: 'x' }
      ])
    ).toEqual([
      { diagramXmlPath: 'a', editorType: 'drawio' },
      { previewSvgPath: 'b', editorType: 'drawio' },
      { editorType: 'legacy_html' },
      { editorType: 'x' }
    ])
    expect(await upgradeRows(20, 'projects', [{ major: 3 }, { major: 'cs', researchDirection: 'nlp' }])).toEqual([
      { major: '', researchDirection: '' },
      { major: 'cs', researchDirection: 'nlp' }
    ])
    expect(
      await upgradeRows(21, 'module_chat_sessions', [
        { conversationKey: 1, openCodeSessionId: null },
        { messagesJson: '[1]', conversationKey: 'k', openCodeSessionId: 's' }
      ])
    ).toEqual([{ messagesJson: '[]' }, { messagesJson: '[1]', conversationKey: 'k', openCodeSessionId: 's' }])
    const [fresh, kept] = await upgradeRows(23, 'projects', [{}, { memoryConfig: { memoryEnabled: false } }])
    expect(fresh.memoryConfig).toEqual(expect.objectContaining({}))
    expect(Object.keys(fresh.memoryConfig).length).toBeGreaterThan(0)
    expect(kept.memoryConfig).toEqual({ memoryEnabled: false })
  })
})
