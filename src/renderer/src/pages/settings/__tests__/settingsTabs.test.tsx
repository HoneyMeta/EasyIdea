/**
 * What each of the remaining settings tabs shows when it opens (sub-agents, global memory, code
 * editor, Git, TeX, Research Claw, archived sessions, desktop pet, troubleshooting). Recorded on the
 * code as it was before their styles were rewritten.
 */
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

// a whole screen per test: slower than the default 5 s when the full run keeps every core busy
vi.setConfig({ testTimeout: 30_000 })

vi.mock('react-i18next', async () => (await import('./harness/mocks')).reactI18next)
vi.mock('@renderer/i18n', async () => (await import('./harness/mocks')).rendererI18n)
vi.mock('i18next', async () => (await import('./harness/mocks')).i18next)
vi.mock('@renderer/store', async () => (await import('./harness/storeModule')).storeModule)
vi.mock('@renderer/components/TopView', async () => (await import('./harness/mocks')).topView)
vi.mock('@renderer/components/VirtualList', async () => (await import('./harness/mocks')).virtualList)
vi.mock('@renderer/components/CodeEditor', async () => (await import('./harness/mocks')).codeEditor)
vi.mock('@renderer/databases', async () => (await import('./harness/mocks')).databases)
vi.mock('@renderer/context/ThemeProvider', () => ({
  useTheme: () => ({ theme: 'light', settedTheme: 'light', setTheme: () => undefined }),
  ThemeProvider: ({ children }: { children?: ReactNode }) => children
}))

import ArchivedSessionsSettings from '../ArchivedSessionsSettings'
import CodeEditorSettings from '../CodeEditorSettings'
import DesktopPetSettings from '../DesktopPetSettings'
import GitSettings from '../GitSettings'
import OpenCodeMemorySettings from '../OpenCodeMemorySettings'
import ResearchClawSettings from '../ResearchClawSettings'
import SubagentSettings from '../SubagentSettings'
import TeXSettings from '../TeXSettings'
import TroubleshootingSettings from '../TroubleshootingSettings'
import { onApi } from './harness/env'
import { recorded, renderScreen, screenOutline, settle } from './harness/render'

const answers: Record<string, unknown> = {
  'openCodeAgents.list': [],
  'openCodeMemory.getConfig': {},
  'openCodeMemory.health': { ok: true },
  'system.getGitPathInfo': { path: 'C:/Program Files/Git/bin/git.exe', source: 'system' },
  'latex.detect': { found: false },
  'researchClaw.getChannelConfig': {},
  'desktopPet.getConfig': { enabled: false, skin: 'default', size: 160 },
  'desktopPet.listSkins': [],
  'config.get': undefined
}

async function show(screen: ReactNode) {
  renderScreen(<>{screen}</>, {
    setup: () => {
      for (const [path, value] of Object.entries(answers)) onApi(path, async () => value)
    }
  })
  await settle(5)
  return { outline: screenOutline(), api: recorded().api.map(([path]) => path) }
}

describe('settings tabs', () => {
  it.each([
    ['sub-agents', <SubagentSettings key="a" />],
    ['global memory', <OpenCodeMemorySettings key="b" />],
    ['code editor', <CodeEditorSettings key="c" />],
    ['git', <GitSettings key="d" />],
    ['tex', <TeXSettings key="e" />],
    ['research claw', <ResearchClawSettings key="f" />],
    ['archived sessions', <ArchivedSessionsSettings key="g" />],
    ['desktop pet', <DesktopPetSettings key="h" />],
    ['troubleshooting', <TroubleshootingSettings key="i" />]
  ])('shows %s', async (_name, screen) => {
    expect(await show(screen)).toMatchSnapshot()
  })
})
