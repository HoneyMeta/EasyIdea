import Emittery from 'emittery'

/** In-window event bus between modules that do not share React state. */
export const EventEmitter = new Emittery()

export interface CodingRemoteFileWrittenEvent {
  projectId: string
  projectDataPath: string
  profileId: string
  filePath: string
}

export interface DataHubItemChangedEvent {
  action: 'add' | 'update' | 'delete'
  itemId: string
  projectId?: string
  updates?: Record<string, unknown>
}

/** AI 通过 datahub_canvas_* 工具改动画布 XML 时的实时推送（编辑器据此刷新内嵌 draw.io）。 */
export interface DataHubCanvasXmlChangedEvent {
  itemId: string
  xml: string
  /** merge=增量合并进画布（保留视角），replace=整体重载（如清空画布） */
  mode?: 'merge' | 'replace'
}

export interface OpenCodeSessionRenamedEvent {
  sessionId: string
  storedTitle: string
  surface?: string
  surfaceSessionKey?: string
  title: string
  workingDirectory?: string
}

/** Each name maps to itself, so `EVENT_NAMES.X` is the string 'X'. */
function eventNames<const Name extends string>(...names: Name[]): { readonly [N in Name]: N } {
  return Object.fromEntries(names.map((name) => [name, name])) as { [N in Name]: N }
}

/**
 * Bus event names. Some are suffixed with an id, e.g. `${LOCATE_MESSAGE}:${messageId}`.
 */
export const EVENT_NAMES = eventNames(
  // chat
  'MESSAGE_COMPLETE',
  'LOCATE_MESSAGE',
  'MESSAGE_SELECTION_ASSISTANT_RESULT',
  // project modules
  'CODING_REMOTE_FILE_WRITTEN',
  'JOURNALS_SMART_MATCH_SYNC',
  'DATAHUB_ITEM_CHANGED',
  'DATAHUB_CANVAS_XML_CHANGED',
  // OpenCode sessions
  'OPEN_CODE_SESSION_RENAMED',
  'RESEARCH_CLAW_SESSION_METADATA_CHANGED'
)
