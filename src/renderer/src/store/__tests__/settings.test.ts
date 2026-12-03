import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import * as settings from '../settings'

const reducer = settings.default
const recorded = JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'settings-slice.json'), 'utf8'))
const fresh = () => structuredClone(settings.initialState)

describe('settings slice', () => {
  it('starts from the recorded defaults', () => {
    const { userId, language, apiServer, ...rest } = settings.initialState
    expect(JSON.parse(JSON.stringify({ ...rest, apiServer: { ...apiServer, apiKey: '<random>' } }))).toEqual(
      recorded.defaults
    )
    expect(typeof userId).toBe('string')
    expect(apiServer.apiKey.startsWith('cs-sk-')).toBe(true)
    expect(typeof language).toBe('string')
  })

  it('keeps every action creator and its action type', () => {
    const exported = Object.entries(settings)
      .filter(([, value]) => typeof value === 'function' && typeof (value as { type?: unknown }).type === 'string')
      .map(([name, value]) => [name, (value as { type: string }).type])
      .sort()
    expect(exported).toEqual(recorded.actions)
  })

  it('stores plain values as given and flips the sidebar toggles', () => {
    let state = reducer(fresh(), settings.setFontSize(18))
    state = reducer(state, settings.setProxyUrl(undefined))
    state = reducer(state, settings.toggleShowAssistants())
    state = reducer(state, settings.toggleShowTopics())
    state = reducer(state, settings.setTray(false))
    expect(state).toMatchObject({
      fontSize: 18,
      proxyUrl: undefined,
      showAssistants: false,
      showTopics: false,
      tray: false
    })
  })

  it('normalises the interface language', () => {
    expect(reducer(fresh(), settings.setLanguage('zh-cn' as any)).language).toBe('zh-CN')
  })

  it('updates only the given fields of nested option objects', () => {
    let state = reducer(fresh(), settings.setCodeEditor({ fontSize: 16, minimap: undefined, wordWrap: false }))
    expect(state.codeEditor).toEqual({ ...settings.initialState.codeEditor, fontSize: 16, wordWrap: false })
    state = reducer(state, settings.setCodeExecution({ timeoutMinutes: 5 }))
    expect(state.codeExecution).toEqual({ enabled: false, timeoutMinutes: 5 })
    state = reducer(state, settings.setCodeViewer({ themeDark: 'one-dark-pro' }))
    expect(state.codeViewer).toEqual({ themeLight: 'auto', themeDark: 'one-dark-pro' })
    state = reducer(state, settings.setSidebarIcons({ disabled: ['git'] }))
    expect(state.sidebarIcons).toEqual({ visible: settings.initialState.sidebarIcons.visible, disabled: ['git'] })
  })

  it('replaces the API server config when one field changes', () => {
    const before = fresh()
    const after = reducer(before, settings.setApiServerEnabled(true))
    expect(after.apiServer).not.toBe(before.apiServer)
    expect(after.apiServer).toEqual({ ...before.apiServer, enabled: true })
    expect(reducer(after, settings.setApiServerApiKey('k')).apiServer.apiKey).toBe('k')
  })

  it('recreates the git options missing from older stored state', () => {
    const old = { ...fresh(), git: undefined } as any
    expect(reducer(old, settings.setGitShowInSidebar(false)).git).toEqual({ enabled: true, showInSidebar: false })
    expect(reducer({ ...old }, settings.setGitEnabled(false)).git).toEqual({ enabled: false, showInSidebar: true })
  })

  it('merges and normalises the OpenCode memory options', () => {
    const state = reducer({ ...fresh(), openCodeMemory: undefined } as any, settings.setOpenCodeMemoryConfig({}))
    expect(state.openCodeMemory).toEqual(settings.initialState.openCodeMemory)
  })
})
