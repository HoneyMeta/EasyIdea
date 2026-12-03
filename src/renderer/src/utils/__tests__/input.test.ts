import type { SendMessageShortcut } from '@renderer/store/settings'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getFilesFromDropEvent, isSendMessageKeyPressed } from '../input'

const fileApi = { getPathForFile: vi.fn(), get: vi.fn() }

beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(window, 'api', { value: { file: fileApi }, writable: true, configurable: true })
})

type Mods = Partial<Record<'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey', boolean>>
const keyEvent = (mods: Mods = {}) =>
  ({
    key: 'Enter',
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    ...mods
  }) as React.KeyboardEvent<HTMLTextAreaElement>

describe('send shortcut', () => {
  const cases: [SendMessageShortcut, Mods][] = [
    ['Enter', {}],
    ['Ctrl+Enter', { ctrlKey: true }],
    ['Command+Enter', { metaKey: true }],
    ['Alt+Enter', { altKey: true }],
    ['Shift+Enter', { shiftKey: true }]
  ]

  it.each(cases)('%s needs exactly its modifier', (shortcut, mods) => {
    expect(isSendMessageKeyPressed(keyEvent(mods), shortcut)).toBe(true)
    for (const [, other] of cases.filter(([s]) => s !== shortcut)) {
      expect(isSendMessageKeyPressed(keyEvent(other), shortcut)).toBe(false)
    }
    expect(isSendMessageKeyPressed(keyEvent({ ...mods, shiftKey: true, ctrlKey: true }), shortcut)).toBe(false)
  })

  it('rejects unknown shortcuts', () => {
    expect(isSendMessageKeyPressed(keyEvent(), 'Fn+Enter' as SendMessageShortcut)).toBe(false)
  })
})

describe('dropped files', () => {
  const dropOf = (files: File[], items: unknown[] = []) =>
    ({
      dataTransfer: { files: Object.assign([...files], { length: files.length }), items }
    }) as unknown as React.DragEvent<HTMLDivElement>

  it('looks up OS files by path and skips failures', async () => {
    const a = new File(['a'], 'a.txt')
    const b = new File(['b'], 'b.txt')
    const c = new File(['c'], 'c.txt')
    fileApi.getPathForFile.mockImplementation((file: File) => {
      if (file === c) throw new Error('Path error')
      return file === a ? '/a.txt' : ''
    })
    fileApi.get.mockImplementation(async (path: string) => ({ path }))
    expect(await getFilesFromDropEvent(dropOf([a, b, c]))).toEqual([{ path: '/a.txt' }])
  })

  it('drops lookups that fail or return nothing', async () => {
    const a = new File(['a'], 'a.txt')
    const b = new File(['b'], 'b.txt')
    fileApi.getPathForFile.mockImplementation((file: File) => `/${file.name}`)
    fileApi.get.mockImplementation(async (path: string) => {
      if (path === '/a.txt') throw new Error('gone')
      return null
    })
    expect(await getFilesFromDropEvent(dropOf([a, b]))).toEqual([])
  })

  it('reads files dragged from the code tree', async () => {
    fileApi.get.mockImplementation(async (path: string) => (path === '/missing' ? null : { path }))
    const item = {
      type: 'codefiles',
      getAsString: (cb: (s: string) => void) => cb(JSON.stringify(['/x.ts', '/missing', '/y.ts']))
    }
    expect(await getFilesFromDropEvent(dropOf([], [{ type: 'text/plain' }, item]))).toEqual([
      { path: '/x.ts' },
      { path: '/y.ts' }
    ])
  })

  it('returns nothing for other drops', async () => {
    expect(await getFilesFromDropEvent(dropOf([], [{ type: 'text/plain' }]))).toEqual([])
  })
})
