/**
 * The app's IndexedDB database (`EasyIdea`, via Dexie): files, topics, message blocks, settings,
 * quick phrases, translation data, the project data of the research workspace and the mind maps of
 * the notes page.
 *
 * Table names, index specs and version numbers are stored in every user's database and must not
 * change; a schema change needs a new version. The database got its name at version 13 (commit
 * 2ac44951a, 2026-02-26), so no `EasyIdea` database is older than that and the earlier version
 * declarations (which had no upgrade steps left) are gone. A new database is created directly
 * with the newest schema.
 */
import type { CustomTranslateLanguage, FileMetadata, QuickPhrase, TranslateHistory } from '@renderer/types'
import type * as EI from '@renderer/types/easyidea'
import type {
  MindMapNodeRecord,
  MindMapQuestionRecord,
  MindMapRecord,
  MindMapSnapshotRecord
} from '@renderer/types/mindMap'
import type { Message, MessageBlock } from '@renderer/types/newMessage'
import type { ReadingNote } from '@renderer/types/readingNote'
import type { SkillBinding } from '@renderer/types/skill'
import { DEFAULT_OPENCODE_MEMORY_PROJECT_CONFIG } from '@shared/openCodeMemory'
import { Dexie, type EntityTable, type Transaction } from 'dexie'

type Table<Row extends { id: string }> = EntityTable<Row, 'id'>

export const db = new Dexie('EasyIdea', { chromeTransactionDurability: 'strict' }) as Dexie & {
  files: Table<FileMetadata>
  topics: Table<{ id: string; messages: Message[] }>
  settings: Table<{ id: string; value: any }>
  /** Notes of the removed knowledge base; still declared so existing databases open. Unused. */
  knowledge_notes: Table<{ id: string } & Record<string, unknown>>
  translate_history: Table<TranslateHistory>
  quick_phrases: Table<QuickPhrase>
  message_blocks: Table<MessageBlock>
  translate_languages: Table<CustomTranslateLanguage>
  projects: Table<EI.Project>
  idea_maps: Table<EI.IdeaMap>
  idea_annotations: Table<EI.IdeaAnnotation>
  idea_snapshots: Table<EI.IdeaSnapshot>
  writing_items: Table<EI.WritingItem>
  writing_snapshots: Table<EI.WritingSnapshot>
  report_items: Table<EI.ReportItem>
  report_releases: Table<EI.ReportRelease>
  datahub_items: Table<EI.DatahubItem>
  references: Table<EI.Reference>
  authors: Table<EI.Author>
  research_workflow_runs: Table<EI.ResearchWorkflowRun>
  module_chat_sessions: Table<EI.ModuleChatSession>
  journal_submission_sessions: Table<EI.JournalSubmissionSession>
  skill_bindings: Table<SkillBinding>
  coding_workspace_profiles: Table<EI.CodingWorkspaceProfile>
  coding_workspace_state: Table<EI.CodingWorkspaceSelection>
  reading_notes: Table<ReadingNote>
  mind_maps: Table<MindMapRecord>
  mind_map_nodes: Table<MindMapNodeRecord>
  mind_map_questions: Table<MindMapQuestionRecord>
  mind_map_snapshots: Table<MindMapSnapshotRecord>
}

// ---------------------------------------------------------------------------------------------
// Index specs. Each version below declares the complete table list, built from these pieces.
// ---------------------------------------------------------------------------------------------

/** Chat data: files, topics and their message blocks, settings, phrases and translation data. */
const chatTables = {
  files: 'id, name, origin_name, path, size, ext, type, created_at, count',
  topics: '&id',
  settings: '&id, value',
  knowledge_notes: '&id, baseId, type, content, created_at, updated_at',
  translate_history: '&id, sourceText, targetText, sourceLanguage, targetLanguage, createdAt',
  translate_languages: '&id, langCode',
  quick_phrases: 'id',
  message_blocks: 'id, messageId, file.id'
}

/** The research workspace as it stood at version 13. */
const workspaceTablesV13 = {
  projects: '&id, name, createdAt, updatedAt',
  idea_maps: '&id, projectId, title',
  idea_annotations: '&id, mapId, nodeId',
  idea_snapshots: '&id, mapId, createdAt',
  writing_items: '&id, projectId, itemType, orderIndex',
  writing_snapshots: '&id, itemId, createdAt',
  report_items: '&id, projectId, itemType',
  report_releases: '&id, itemId, createdAt',
  datahub_items: '&id, projectId, type, name, createdAt',
  references: '&id, projectId, createdAt',
  authors: '&id, projectId, orderIndex',
  module_chat_sessions: '&id, [projectId+moduleType], updatedAt'
}

/** Tables added later, in the version that introduced them. */
const addedIn = {
  14: {
    skill_bindings:
      '&id, scope, projectId, filename, provider, enabled, *moduleKeys, [scope+filename], [scope+projectId]'
  },
  15: { journal_submission_sessions: '&id, projectId, journalId, status, phase, updatedAt' },
  17: { research_workflow_runs: '&id, projectId, status, currentStageId, updatedAt, createdAt' },
  19: {
    coding_workspace_profiles: '&id, projectId, kind, updatedAt, lastUsedAt',
    coding_workspace_state: '&id, projectId, activeKind, activeProfileId, updatedAt'
  },
  22: {
    reading_notes:
      '&id, scope, projectId, referenceId, source, createdAt, updatedAt, deletedAt, [scope+projectId], [referenceId+updatedAt]'
  },
  // mind maps of the notes page, their nodes, the questions typed to the AI and undo snapshots
  24: {
    mind_maps: '&id, kind, updatedAt',
    mind_map_nodes: '&id, mapId, [mapId+parentId], questionId',
    mind_map_questions: '&id, createdAt, status, textKey, sessionId',
    mind_map_snapshots: '&id, mapId, [mapId+createdAt]'
  }
} as const

/** The complete table list of `version`: the version-13 tables plus every table added up to it. */
function tablesAt(version: number): Record<string, string> {
  const later = Object.entries(addedIn)
    .filter(([since]) => Number(since) <= version)
    .map(([, tables]) => tables)
  return Object.assign({}, chatTables, workspaceTablesV13, ...later)
}

// ---------------------------------------------------------------------------------------------
// Upgrade steps (they fill in fields that newer code expects on stored rows)
// ---------------------------------------------------------------------------------------------

/** Rewrites every row of `table` in place. */
const eachRow = (tx: Transaction, table: string, edit: (row: any) => void) =>
  tx.table(table).toCollection().modify(edit)

/** v16: diagrams made before the editor choice existed open in draw.io when they have draw.io files. */
async function defaultDiagramEditor(tx: Transaction) {
  await eachRow(tx, 'datahub_items', (item) => {
    if (!item.editorType) item.editorType = item.diagramXmlPath || item.previewSvgPath ? 'drawio' : 'legacy_html'
  })
}

/** v20: projects get the text fields major and researchDirection. */
async function defaultProjectTexts(tx: Transaction) {
  await eachRow(tx, 'projects', (project) => {
    for (const field of ['major', 'researchDirection']) {
      if (typeof project[field] !== 'string') project[field] = ''
    }
  })
}

/** v21: chat sessions store their messages as a JSON string; non-string session keys are dropped. */
async function normaliseChatSessions(tx: Transaction) {
  await eachRow(tx, 'module_chat_sessions', (session) => {
    if (typeof session.messagesJson !== 'string') session.messagesJson = '[]'
    for (const field of ['conversationKey', 'openCodeSessionId']) {
      if (typeof session[field] !== 'string') delete session[field]
    }
  })
}

/** v23: projects get the default OpenCode memory configuration. */
async function defaultProjectMemory(tx: Transaction) {
  await eachRow(tx, 'projects', (project) => {
    if (!project.memoryConfig) project.memoryConfig = { ...DEFAULT_OPENCODE_MEMORY_PROJECT_CONFIG }
  })
}

const upgrades: Record<number, (tx: Transaction) => Promise<void>> = {
  16: defaultDiagramEditor,
  20: defaultProjectTexts,
  21: normaliseChatSessions,
  23: defaultProjectMemory
}

// Version 18 was never used.
for (const version of [13, 14, 15, 16, 17, 19, 20, 21, 22, 23, 24]) {
  const declared = db.version(version).stores(tablesAt(version))
  const upgrade = upgrades[version]
  if (upgrade) declared.upgrade(upgrade)
}

export default db
