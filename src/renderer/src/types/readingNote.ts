export type ReadingNoteScope = 'global' | 'project' | 'reference'

export type ReadingNoteSource = 'user' | 'ai'

export type ReadingNoteEditorMode = 'page' | 'edgeless'

export type ReadingNotePanelPlacement = 'left' | 'right' | 'top' | 'bottom'

export interface ReadingNoteBadgeConfig {
  title: string
  color: string
  icon: string
  size: 'small' | 'medium' | 'large'
  showTitle: boolean
  panelPlacement?: ReadingNotePanelPlacement
  position?: {
    x: number
    y: number
  }
}

export interface ReadingNoteBlockLink {
  referenceId: string
  blockId: string
  pageNumber: number
  rects: Array<{
    left: number
    top: number
    width: number
    height: number
  }>
  text: string
  sectionTitle?: string
  anchorId?: string
  createdFromSelection?: boolean
}

export interface ReadingNoteAffineSnapshot {
  provider: 'easyidea-affine-bridge' | 'easyidea-blocksuite' | 'easyidea-tiptap-note'
  version: 1
  markdown: string
  mode?: ReadingNoteEditorMode
  blocksuite?: {
    docId: string
    json: unknown
  }
  updatedAt: string
}

export interface ReadingNote {
  id: string
  scope: ReadingNoteScope
  projectId?: string
  referenceId?: string
  title: string
  affineSnapshotJson: string
  markdown: string
  blockLinksJson: string
  badgeJson?: string
  source: ReadingNoteSource
  createdAt: string
  updatedAt: string
  deletedAt?: string
  orderIndex?: number
}
