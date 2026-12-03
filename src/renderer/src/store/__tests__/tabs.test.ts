import { describe, expect, it } from 'vitest'

import reducer, { addTab, removeTab, setActiveTab, setTabs, updateTab } from '../tabs'

const start = () => reducer(undefined, { type: '@init' })

describe('tabs slice', () => {
  it('opens on the projects home tab', () => {
    expect(start()).toEqual({ tabs: [{ id: 'home', path: '/projects' }], activeTabId: 'home' })
  })

  it('activates an added tab and does not add the same id twice', () => {
    let state = reducer(start(), addTab({ id: 'a', path: '/a' }))
    state = reducer(state, setActiveTab('home'))
    state = reducer(state, addTab({ id: 'a', path: '/other' }))
    expect(state.tabs).toEqual([
      { id: 'home', path: '/projects' },
      { id: 'a', path: '/a' }
    ])
    expect(state.activeTabId).toBe('a')
  })

  it('moves to the last tab when the active one closes and stays put otherwise', () => {
    let state = reducer(
      start(),
      setTabs([
        { id: 'home', path: '/projects' },
        { id: 'a', path: '/a' },
        { id: 'b', path: '/b' }
      ])
    )
    state = reducer(state, setActiveTab('a'))
    state = reducer(state, removeTab('b'))
    expect(state.activeTabId).toBe('a')
    state = reducer(state, removeTab('a'))
    expect(state).toEqual({ tabs: [{ id: 'home', path: '/projects' }], activeTabId: 'home' })
    expect(reducer(state, removeTab('missing'))).toEqual(state)
  })

  it('patches a tab in place', () => {
    const state = reducer(start(), updateTab({ id: 'home', updates: { path: '/projects?x=1' } }))
    expect(state.tabs[0]).toEqual({ id: 'home', path: '/projects?x=1' })
    expect(reducer(state, updateTab({ id: 'missing', updates: { path: '/' } }))).toEqual(state)
  })
})
