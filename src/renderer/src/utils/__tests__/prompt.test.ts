import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { containsSupportedVariables, replacePromptVariables } from '../prompt'

const state = vi.hoisted(() => ({
  settings: { language: 'zh-CN', userName: 'MockUser' } as { language: string; userName: string },
  llm: { defaultModel: { name: 'Default-Model' } as { name: string } | undefined }
}))
vi.mock('@renderer/store', () => ({ default: { getState: () => state } }))

const api = { system: { getDeviceType: vi.fn() }, getAppInfo: vi.fn() }
const NOW = new Date('2024-01-01T12:00:00Z')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  Object.defineProperty(window, 'api', { value: api, writable: true, configurable: true })
  api.system.getDeviceType.mockResolvedValue('macOS')
  api.getAppInfo.mockResolvedValue({ arch: 'darwin64' })
  state.settings = { language: 'zh-CN', userName: 'MockUser' }
  state.llm.defaultModel = { name: 'Default-Model' }
})

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('prompt placeholders', () => {
  it('fills every supported placeholder', async () => {
    const template = [
      'date {{date}}',
      'time {{time}}',
      'datetime {{datetime}}',
      'os {{system}}',
      'cpu {{arch}}',
      'lang {{language}}',
      'model {{model_name}}',
      'user {{username}} / {{username}}'
    ].join('\n')
    const day = { weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric' } as const
    expect(await replacePromptVariables(template, 'Super-Model-X')).toBe(
      [
        `date ${NOW.toLocaleDateString(undefined, day)}`,
        `time ${NOW.toLocaleTimeString()}`,
        `datetime ${NOW.toLocaleString(undefined, { ...day, hour: 'numeric', minute: 'numeric', second: 'numeric' })}`,
        'os macOS',
        'cpu darwin64',
        'lang zh-CN',
        'model Super-Model-X',
        'user MockUser / MockUser'
      ].join('\n')
    )
  })

  it('uses the default model and a placeholder user name when missing', async () => {
    state.settings.userName = ''
    expect(await replacePromptVariables('{{model_name}} {{username}}')).toBe('Default-Model Unknown Username')
  })

  it('falls back when a value cannot be read', async () => {
    api.system.getDeviceType.mockRejectedValue(new Error('API Error'))
    api.getAppInfo.mockRejectedValue(new Error('API Error'))
    expect(await replacePromptVariables('System: {{system}}, Architecture: {{arch}}')).toBe(
      'System: Unknown System, Architecture: Unknown Architecture'
    )
  })

  it('leaves text without placeholders and non-strings alone', async () => {
    expect(await replacePromptVariables('plain {{unknown}}')).toBe('plain {{unknown}}')
    expect(await replacePromptVariables(null as unknown as string)).toBeNull()
    expect(api.system.getDeviceType).not.toHaveBeenCalled()
  })

  it('detects whether a prompt uses placeholders', () => {
    expect(containsSupportedVariables('Hi {{username}}')).toBe(true)
    expect(containsSupportedVariables('Hi {{nobody}}')).toBe(false)
  })
})
