import { describe, expect, it } from 'vitest'

import reducer, * as rt from '../runtime'

const run = (...actions: any[]) =>
  actions.reduce((state, action) => reducer(state, action), reducer(undefined, { type: '@init' }))

describe('runtime slice', () => {
  it('starts idle', () => {
    const state = run()
    expect([state.generating, state.translating, state.searching, state.filesPath]).toEqual([false, false, false, ''])
    expect(state.update).toEqual({
      info: null,
      checking: false,
      downloading: false,
      downloaded: false,
      downloadProgress: 0,
      available: false,
      ignore: false
    })
    expect(state.chat).toEqual({ renamingTopics: [], newlyRenamedTopics: [] })
  })

  it('falls back to the app logo and merges partial update and export states', () => {
    const state = run(
      rt.setAvatar('me.png'),
      rt.setUpdateState({ checking: true }),
      rt.setExportState({ isExporting: true })
    )
    expect(state.avatar).toBe('me.png')
    expect(state.update).toMatchObject({ checking: true, downloading: false })
    expect(state.export.isExporting).toBe(true)
    expect(reducer(state, rt.setAvatar(null)).avatar).not.toBe('me.png')
  })
})
