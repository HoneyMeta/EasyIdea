/** A node of the notes tree (folder, file or placeholder hint). */
export interface NotesTreeNode {
  id: string
  /** Display name, without file extension. */
  name: string
  type: 'folder' | 'file' | 'hint'
  /** Path relative to the notes root. */
  treePath: string
  /** Absolute path on disk. */
  externalPath: string
  children?: NotesTreeNode[]
  isStarred?: boolean
  expanded?: boolean
  createdAt: string
  updatedAt: string
}
