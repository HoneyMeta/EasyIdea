import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

// Small, fixed stand-ins for the configuration the migrations read, so the expected
// output does not change whenever the built-in provider or model lists change.
vi.mock('@renderer/config/providers', () => ({
  SYSTEM_PROVIDERS: [
    { id: 'easyidea', name: 'EasyIdea', type: 'openai', apiHost: '', models: [{ id: 'sys-ei', provider: 'easyidea' }] },
    { id: 'easyidea-enterprise', name: 'EasyIdea Enterprise', type: 'openai', apiHost: '', models: [] },
    { id: 'openai', name: 'OpenAI', type: 'openai', apiHost: 'https://api.openai.com', models: [] }
  ]
}))
vi.mock('@renderer/config/models', () => ({
  SYSTEM_MODELS: {
    easyidea: [{ id: 'ei-1', provider: 'easyidea', name: 'EI One', maxContextTokens: 100000 }],
    openai: [{ id: 'gpt-b', provider: 'openai', name: 'B', maxContextTokens: 200000 }]
  }
}))
vi.mock('@renderer/config/sidebar', () => {
  const icons = ['projects', 'mcp', 'openclaw', 'git']
  return { DEFAULT_SIDEBAR_ICONS: icons, isSidebarIcon: (icon: unknown) => icons.includes(icon as string) }
})
vi.mock('../shortcuts', () => ({
  initialState: {
    shortcuts: [
      { key: 'zoom_in', shortcut: ['CommandOrControl', '='], enabled: true },
      { key: 'research_claw_window', shortcut: ['CommandOrControl', 'Shift', 'R'], enabled: true },
      { key: 'screenshot', shortcut: ['Ctrl', 'Alt', 'Q'], editable: true, enabled: true, system: true },
      { key: 'project_editor_search', shortcut: ['CommandOrControl', 'Shift', 'F'], enabled: true }
    ]
  }
}))

import migrate from '../migrate'

const fixtureDir = join(__dirname, '__fixtures__')
const readFixture = (name: string) => JSON.parse(readFileSync(join(fixtureDir, name), 'utf8'))

/**
 * Migrations 199-216 must keep producing exactly the state that the original
 * implementation produced. The expected file was recorded from that implementation; migration 217
 * finds nothing to change in these fixtures.
 */
describe('persisted state migrations', () => {
  const inputs: Record<string, any> = readFixture('persisted-v198.json')
  const expected: Record<string, any> = readFixture('persisted-v198.expected.json')

  it.each(Object.keys(inputs))('upgrades the %s fixture to version 216 exactly as recorded', async (name) => {
    const upgraded = await migrate(structuredClone(inputs[name]), 216)
    expect(JSON.parse(JSON.stringify(upgraded))).toEqual(expected[name])
  })

  it.each(Object.keys(inputs))('upgrades the %s fixture to version 217 with nothing more to change', async (name) => {
    const upgraded = await migrate(structuredClone(inputs[name]), 217)
    expect(JSON.parse(JSON.stringify(upgraded))).toEqual(expected[name])
  })

  it('leaves state that is already current untouched', async () => {
    const current = { settings: { language: 'en-US' }, _persist: { version: 217, rehydrated: false } }
    expect(await migrate(structuredClone(current) as any, 217)).toEqual(current)
  })

  it('passes undefined state through', async () => {
    expect(await migrate(undefined, 217)).toBeUndefined()
  })
})

describe('migration 217: the Claude subscription sign-in is gone', () => {
  const inputs: Record<string, any> = readFixture('persisted-v198.json')
  const expected: Record<string, any> = readFixture('persisted-v198.expected.json')
  const claude = (extra: Record<string, unknown>) => ({
    id: 'anthropic',
    name: 'Claude',
    type: 'anthropic',
    apiHost: 'https://api.anthropic.com/v1',
    models: [],
    ...extra
  })

  it('turns providers that used the sign-in back into API-key providers and keeps their keys', async () => {
    const stored = structuredClone(inputs.full)
    stored.llm.providers.push(
      claude({ authType: 'oauth', apiKey: 'kept-key', enabled: true }),
      claude({ id: 'my-claude', authType: 'oauth', apiKey: '' }),
      claude({ id: 'keyed', authType: 'apiKey', apiKey: 'k' }),
      claude({ id: 'plain', apiKey: 'p' })
    )

    const upgraded = JSON.parse(JSON.stringify(await migrate(stored, 217)))

    expect(upgraded.llm.providers.slice(-4)).toEqual([
      claude({ authType: 'apiKey', apiKey: 'kept-key', enabled: true }),
      claude({ id: 'my-claude', authType: 'apiKey', apiKey: '' }),
      claude({ id: 'keyed', authType: 'apiKey', apiKey: 'k' }),
      claude({ id: 'plain', apiKey: 'p' })
    ])
    expect({ ...upgraded, llm: { ...upgraded.llm, providers: upgraded.llm.providers.slice(0, -4) } }).toEqual(
      expected.full
    )
  })

  it('runs on state stored by version 216', async () => {
    const stored = {
      llm: { providers: [claude({ authType: 'oauth', apiKey: 'kept-key' }), null] },
      _persist: { version: 216, rehydrated: false }
    }
    const upgraded = (await migrate(structuredClone(stored) as any, 217)) as any
    expect(upgraded.llm.providers).toEqual([claude({ authType: 'apiKey', apiKey: 'kept-key' }), null])
  })

  it('copes with state without a provider list', async () => {
    const stored = { settings: { language: 'en-US' }, _persist: { version: 216, rehydrated: false } }
    expect(await migrate(structuredClone(stored) as any, 217)).toEqual(stored)
  })
})

describe('migration 218: the screenshot shortcut', () => {
  const screenshot = { key: 'screenshot', shortcut: ['Ctrl', 'Alt', 'Q'], editable: true, enabled: true, system: true }
  const stored = (shortcuts: unknown[]) => ({ shortcuts: { shortcuts }, _persist: { version: 217, rehydrated: false } })

  it('adds Ctrl+Alt+Q after the ResearchClaw shortcut', async () => {
    const before = [
      { key: 'zoom_in', shortcut: ['CommandOrControl', '='], enabled: true },
      { key: 'research_claw_window', shortcut: ['Alt', 'O'], enabled: true },
      { key: 'project_editor_search', shortcut: ['CommandOrControl', 'F'], enabled: true }
    ]
    const upgraded = (await migrate(structuredClone(stored(before)) as any, 218)) as any
    expect(upgraded.shortcuts.shortcuts).toEqual([before[0], before[1], screenshot, before[2]])
  })

  it('keeps a screenshot shortcut the user already has', async () => {
    const mine = { key: 'screenshot', shortcut: ['Alt', 'S'], editable: true, enabled: false, system: true }
    const upgraded = (await migrate(structuredClone(stored([mine])) as any, 218)) as any
    expect(upgraded.shortcuts.shortcuts).toEqual([mine])
  })

  it('appends it when the ResearchClaw shortcut is missing', async () => {
    const only = [{ key: 'zoom_in', shortcut: ['CommandOrControl', '='], enabled: true }]
    const upgraded = (await migrate(structuredClone(stored(only)) as any, 218)) as any
    expect(upgraded.shortcuts.shortcuts).toEqual([only[0], screenshot])
  })

  it('upgrades the recorded fixtures with only the screenshot shortcut added', async () => {
    const inputs: Record<string, any> = readFixture('persisted-v198.json')
    const expected: Record<string, any> = readFixture('persisted-v198.expected.json')
    for (const name of Object.keys(inputs)) {
      const upgraded = JSON.parse(JSON.stringify(await migrate(structuredClone(inputs[name]), 218)))
      const list: any[] | undefined = upgraded.shortcuts?.shortcuts
      if (!list) {
        expect(upgraded).toEqual(expected[name])
        continue
      }
      expect(list.filter((entry) => entry.key === 'screenshot')).toHaveLength(1)
      expect({
        ...upgraded,
        shortcuts: { ...upgraded.shortcuts, shortcuts: list.filter((e) => e.key !== 'screenshot') }
      }).toEqual(expected[name])
    }
  })

  it('copes with state without a shortcuts slice', async () => {
    const bare = { settings: { language: 'en-US' }, _persist: { version: 217, rehydrated: false } }
    expect(await migrate(structuredClone(bare) as any, 218)).toEqual(bare)
  })
})

describe('upgrading a 2.0.46 state keeps the notes settings', () => {
  // the `note` slice as 2.0.46 (persist version 214) stores it, with a notes folder the user chose
  const notesOf2046 = {
    activeFilePath: 'D:/Research/MyNotes/Sub/nested.md',
    settings: {
      isFullWidth: false,
      fontFamily: 'serif',
      fontSize: 20,
      showTableOfContents: false,
      defaultViewMode: 'read',
      defaultEditMode: 'source',
      showTabStatus: true,
      showWorkspace: false
    },
    notesPath: String.raw`D:\Research\MyNotes`,
    sortType: 'sort_updated_desc',
    starredPaths: ['D:/Research/MyNotes/second-folder.md'],
    expandedPaths: ['D:/Research/MyNotes/Sub', 'D:/Research/MyNotes/Sub/Deeper']
  }
  const storedBy2046 = () => ({
    settings: { language: 'zh-CN', sidebarIcons: { visible: ['projects', 'notes', 'mcp'], disabled: [] } },
    llm: { providers: [] },
    note: structuredClone(notesOf2046),
    paintings: { items: [] },
    translate: {},
    _persist: { version: 214, rehydrated: false }
  })

  it('carries the note slice to version 217 with every value intact', async () => {
    const upgraded = JSON.parse(JSON.stringify(await migrate(storedBy2046() as any, 217)))
    expect(upgraded.note).toEqual(notesOf2046)
  })

  it('still drops the slices of the removed features next to it', async () => {
    const upgraded = (await migrate(storedBy2046() as any, 217)) as Record<string, unknown>
    expect(upgraded).not.toHaveProperty('paintings')
    expect(upgraded).not.toHaveProperty('translate')
    expect(upgraded).toHaveProperty('note')
  })

  it.each([215, 216])('keeps the slice when the upgrade stops at %s', async (version) => {
    const upgraded = JSON.parse(JSON.stringify(await migrate(storedBy2046() as any, version)))
    expect(upgraded.note).toEqual(notesOf2046)
  })
})
