/**
 * The `note` slice: settings of the notes feature, saved with the rest of the store under the
 * redux-persist key `easyidea`.
 *
 * Its shape is stored data and stays as 2.0.46 wrote it: the notes folder, the Markdown editor and
 * display settings, the tree order, the starred and expanded paths and the file that was open.
 * Today only the notes folder is written (filled in at start-up, see `fillDefaultNotesFolder`); every
 * other value is kept exactly as it was stored, so nothing a user had is lost on upgrade.
 */
import { createSlice, type PayloadAction } from '@reduxjs/toolkit'

/** Order of the Markdown notes tree: by name, by last change or by creation, each both ways. */
export type NotesTreeOrder = `sort_${'a2z' | 'z2a' | 'updated_desc' | 'updated_asc' | 'created_desc' | 'created_asc'}`

/** Markdown editor and display settings, as stored. */
export type NotesEditorSettings = Record<
  'isFullWidth' | 'showTableOfContents' | 'showTabStatus' | 'showWorkspace',
  boolean
> & {
  fontFamily: 'default' | 'serif'
  fontSize: number
  /** how a note opens: editable, or read-only */
  defaultViewMode: 'edit' | 'read'
  /** the editable view a note opens in: live preview or Markdown source */
  defaultEditMode: 'preview' | 'source'
}

export type NotesSliceState = {
  /** what was open in the Markdown tree: a node id and the file's absolute path */
  activeNodeId?: string
  activeFilePath?: string
  settings: NotesEditorSettings
  /** folder of the Markdown notes; empty until start-up fills in `<userData>/Data/Notes` */
  notesPath: string
  sortType: NotesTreeOrder
  /** absolute paths with forward slashes */
  starredPaths: string[]
  expandedPaths: string[]
}

// What 2.0.46 starts from: full-width text in the default font at 16 px with a table of contents,
// notes open editable in live preview; tree sorted by name, nothing starred or expanded.
const LOOK = { isFullWidth: true, fontFamily: 'default', fontSize: 16, showTableOfContents: true } as const
const OPENING = {
  defaultViewMode: 'edit',
  defaultEditMode: 'preview',
  showTabStatus: true,
  showWorkspace: true
} as const

export const noteDefaults: NotesSliceState = {
  ...{ activeNodeId: undefined, activeFilePath: undefined, notesPath: '' },
  ...{ sortType: 'sort_a2z', starredPaths: [], expandedPaths: [] },
  settings: { ...LOOK, ...OPENING }
}

const notes = createSlice({
  name: 'note',
  initialState: noteDefaults,
  reducers: {
    notesFolderSet(state, { payload }: PayloadAction<string>) {
      state.notesPath = payload
    }
  }
})

export const { notesFolderSet } = notes.actions

type NotesStore = {
  getState: () => { note?: Partial<NotesSliceState> }
  dispatch: (action: ReturnType<typeof notesFolderSet>) => unknown
}

/**
 * A store without a notes folder (a new install) gets the app's default one, `<userData>/Data/Notes`,
 * which the main process creates at start-up. A folder that is already set is never touched. Returns
 * the folder it set, or null.
 */
export async function fillDefaultNotesFolder(
  store: NotesStore,
  appInfo: () => Promise<{ notesPath?: string }>
): Promise<string | null> {
  if (store.getState().note?.notesPath) return null
  const { notesPath } = await appInfo()
  // the slice may have been filled meanwhile (another window's sync); keep whatever is there
  if (!notesPath || store.getState().note?.notesPath) return null
  store.dispatch(notesFolderSet(notesPath))
  return notesPath
}

export default notes.reducer
