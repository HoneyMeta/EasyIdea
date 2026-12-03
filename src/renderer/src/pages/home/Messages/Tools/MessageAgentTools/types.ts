/**
 * Arguments of the OpenCode tools that have a card, as their tool calls carry them (field names are
 * the tools' own), and the shape of a card.
 */
import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'

/** What a card puts in the antd Collapse: its key, the header and the body. */
export type ToolView = { key: string; label: ReactNode; children: ReactNode }

/** Builds a card from the call's arguments and output; `t` translates its texts. */
export type ToolViewFactory = (args: any, output: any, t: TFunction) => ToolView

export type TextPart = { type: 'text'; text: string }

export type ShellArgs = { command: string; description?: string; timeout?: number; run_in_background?: boolean }
export type SubAgentArgs = { description: string; prompt: string; subagent_type?: string }
export type SkillArgs = { skill: string; args?: string }

export type ReadArgs = { file_path: string; offset?: number; limit?: number }
/** A read returns the file text, or a list of parts of which the text parts count. */
export type ReadResult = string | TextPart[]
export type WriteArgs = { file_path: string; content: string }
type Replacement = { old_string: string; new_string: string; replace_all?: boolean }
export type EditArgs = Replacement & { file_path: string }
export type MultiEditArgs = { file_path: string; edits: Replacement[] }

export type GrepArgs = { pattern: string; path?: string; glob?: string; output_mode?: string }
export type GlobArgs = { pattern: string; path?: string }
export type WebSearchArgs = { query: string }
export type WebFetchArgs = { url: string; prompt?: string }

/** One entry of a TodoWrite list (the pinned to-do panel reads these from stored tool blocks). */
export type TodoItem = {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
  /** The entry phrased as what is happening now ("Writing tests"). */
  activeForm: string
}

export type TodoWriteToolInput = { todos: TodoItem[] }
