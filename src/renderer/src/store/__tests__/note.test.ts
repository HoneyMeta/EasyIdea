import { combineReducers, configureStore } from '@reduxjs/toolkit'
import { describe, expect, it, vi } from 'vitest'

import note, { fillDefaultNotesFolder, noteDefaults, notesFolderSet } from '../note'

const DEFAULT_FOLDER = String.raw`C:\Users\me\AppData\Roaming\EasyIdea\Data\Notes`

/** The `note` entry of `persist:easyidea` in a fresh 2.0.46 profile, before start-up set the folder. */
const STORED_BY_2046 =
  '{"settings":{"isFullWidth":true,"fontFamily":"default","fontSize":16,"showTableOfContents":true,' +
  '"defaultViewMode":"edit","defaultEditMode":"preview","showTabStatus":true,"showWorkspace":true},' +
  '"notesPath":"","sortType":"sort_a2z","starredPaths":[],"expandedPaths":[]}'

const storeWith = (preloaded?: Record<string, unknown>) =>
  configureStore({ reducer: combineReducers({ note }), preloadedState: preloaded as any })

describe('note slice', () => {
  it('starts from the values a new 2.0.46 profile stores, field for field', () => {
    const fresh = note(undefined, { type: '@@init' })
    expect(JSON.parse(JSON.stringify(fresh))).toEqual(JSON.parse(STORED_BY_2046))
    expect(Object.keys(fresh.settings).sort()).toEqual(Object.keys(JSON.parse(STORED_BY_2046).settings).sort())
    expect(fresh.activeFilePath).toBeUndefined()
  })

  it('sets the notes folder and leaves the rest alone', () => {
    const before = { ...noteDefaults, sortType: 'sort_created_asc' as const, starredPaths: ['D:/n/a.md'] }
    expect(note(before, notesFolderSet('D:/n'))).toEqual({ ...before, notesPath: 'D:/n' })
  })
})

describe('fillDefaultNotesFolder', () => {
  it('gives a store without a folder the default one', async () => {
    const store = storeWith()
    const appInfo = vi.fn(async () => ({ notesPath: DEFAULT_FOLDER }))

    await expect(fillDefaultNotesFolder(store, appInfo)).resolves.toBe(DEFAULT_FOLDER)
    expect(store.getState().note.notesPath).toBe(DEFAULT_FOLDER)
  })

  it('never replaces a folder the user chose', async () => {
    const store = storeWith({ note: { ...noteDefaults, notesPath: 'D:/Research/MyNotes' } })
    const appInfo = vi.fn(async () => ({ notesPath: DEFAULT_FOLDER }))

    await expect(fillDefaultNotesFolder(store, appInfo)).resolves.toBeNull()
    expect(appInfo).not.toHaveBeenCalled()
    expect(store.getState().note.notesPath).toBe('D:/Research/MyNotes')
  })

  it('copes with a stored slice that lacks the field', async () => {
    const store = storeWith({ note: { sortType: 'sort_z2a' } })
    await fillDefaultNotesFolder(store, async () => ({ notesPath: DEFAULT_FOLDER }))
    expect(store.getState().note).toEqual({ sortType: 'sort_z2a', notesPath: DEFAULT_FOLDER })
  })

  it('does nothing when the app reports no folder', async () => {
    const store = storeWith()
    await expect(fillDefaultNotesFolder(store, async () => ({}))).resolves.toBeNull()
    expect(store.getState().note.notesPath).toBe('')
  })
})
