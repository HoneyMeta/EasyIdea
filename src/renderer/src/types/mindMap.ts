/**
 * Mind maps of the notes page. The daily mind map (fixed id `daily`) files the questions the user
 * types to the AI; user maps are plain mind maps. Nodes live in their own table so a map can grow to
 * thousands of nodes; times are epoch milliseconds.
 */

/** Id of the daily mind map: created on first use, cannot be deleted. */
export const DAILY_MIND_MAP_ID = 'daily'

export type MindMapKind = 'daily' | 'user'

export interface MindMapRecord {
  id: string
  kind: MindMapKind
  /** the daily map keeps this empty and shows its translated name */
  title: string
  createdAt: number
  updatedAt: number
  /** daily map: when the last restructure ran */
  lastRestructureAt?: number
  /** daily map: questions filed since the last restructure */
  filedSinceRestructure?: number
}

/** A topic (roots included) or the leaf of one filed question. */
export type MindMapNodeKind = 'topic' | 'question'

export interface MindMapNodeRecord {
  id: string
  mapId: string
  /** '' for a root (IndexedDB cannot index null) */
  parentId: string
  /** position among its siblings, ascending */
  order: number
  title: string
  kind: MindMapNodeKind
  collapsed?: boolean
  /** the user created, renamed or moved it: the AI never renames, moves or deletes it (it may add children) */
  locked?: boolean
  /** question leaves: the question this leaf stands for */
  questionId?: string
  createdAt: number
  updatedAt: number
}

/** Where a recorded question was typed. */
export type MindMapQuestionSource = 'module' | 'notes' | 'claw'

/** pending = waiting to be filed; skipped = the model found it too trivial to file. */
export type MindMapQuestionStatus = 'pending' | 'placed' | 'skipped'

export interface MindMapQuestionRecord {
  id: string
  /** what the user typed, at most QUESTION_TEXT_LIMIT characters */
  text: string
  /** key of the message as it was sent, to find it again in a conversation */
  textKey: string
  createdAt: number
  source: MindMapQuestionSource
  /** module chat: the panel's moduleType */
  moduleKey?: string
  sessionScopeKey?: string
  projectId?: string
  projectName?: string
  /** module chat: the OpenCode session id; Research Claw: the topic id */
  sessionId?: string
  /** main-window route of the conversation (module chat and notes) */
  route?: string
  messageId?: string
  status: MindMapQuestionStatus
  /** failed filing attempts */
  attempts?: number
  mapId?: string
  nodeId?: string
  filedAt?: number
}

/** Questions longer than this are cut when recorded. */
export const QUESTION_TEXT_LIMIT = 2000

/** What a change did, so it can be undone. */
export type MindMapChangeKind = 'place' | 'restructure' | 'import' | 'edit'

/** Changes made by the AI; the rest are the user's own edits. */
export const AI_CHANGE_KINDS: readonly MindMapChangeKind[] = ['place', 'restructure', 'import']

export interface MindMapSnapshotRecord {
  id: string
  mapId: string
  createdAt: number
  kind: MindMapChangeKind
  /** short description of the change */
  label: string
  /** rows the change wrote, with the updatedAt they got; a later change of one of them blocks the undo */
  touched: Array<{ id: string; updatedAt: number }>
  /** rows the change modified or deleted, as they were before it */
  before: MindMapNodeRecord[]
  /** rows the change created */
  createdIds: string[]
  /** questions the change updated, as they were before it */
  questionsBefore: MindMapQuestionRecord[]
}

export interface MindMapSettings {
  /** log the questions typed to the AI */
  recordQuestions: boolean
  /** file each new question into the daily map right away */
  autoPlace: boolean
  /** restructure the daily map weekly or every 30 new questions */
  autoRestructure: boolean
}

export const DEFAULT_MIND_MAP_SETTINGS: MindMapSettings = {
  recordQuestions: true,
  autoPlace: true,
  autoRestructure: false
}
