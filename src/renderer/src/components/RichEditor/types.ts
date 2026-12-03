import type { Editor } from '@tiptap/core'
import type { RefObject } from 'react'

/** The rich editor as the note editor uses it: markdown in, markdown out. */
export type RichEditorProps = Partial<{
  /** markdown the editor opens with, the hint for the empty block with the caret, and the markdown after each change */
  initialContent: string
  placeholder: string
  onMarkdownChange: (markdown: string) => void
  /** look: editable or read-only, the toolbar, the whole width instead of a centred column, an extra class */
  editable: boolean
  showToolbar: boolean
  isFullWidth: boolean
  className: string
  /** the content is markdown (always so today; kept for the callers) */
  isMarkdown: boolean
  /** where pasted or uploaded images go: a folder, or the note's default one */
  imageAssetDirectory: string
  imageAssetNoteId: string
}>

/** The flags the toolbar reads: `is*` for a format that is on, `can*` for a command that can run. */
export const FORMATTING_FLAGS = [
  'isBold',
  'canBold',
  'isItalic',
  'canItalic',
  'isUnderline',
  'canUnderline',
  'isStrike',
  'canStrike',
  'isCode',
  'canCode',
  'isParagraph',
  'isHeading1',
  'isHeading2',
  'isHeading3',
  'isBulletList',
  'isOrderedList',
  'isCodeBlock',
  'isBlockquote',
  'isTaskList',
  'isLink',
  'canLink',
  'canUnlink',
  'canUndo',
  'canRedo',
  'isTable',
  'canTable',
  'canImage',
  'isMath',
  'isInlineMath',
  'canMath'
] as const

export type FormattingState = Record<(typeof FORMATTING_FLAGS)[number], boolean>

// The toolbar offers headings 1-3; the editor still opens, shows and edits 4-6 (see editorExtensions.ts).
type HeadingCommand = `heading${1 | 2 | 3}`
type MarkCommand = 'bold' | 'italic' | 'underline' | 'strike' | 'code' | 'link'
type BlockCommand = 'paragraph' | 'bulletList' | 'orderedList' | 'codeBlock' | 'blockquote' | 'taskList'
type InsertCommand = 'table' | 'image' | 'blockMath' | 'inlineMath'

export type FormattingCommand = HeadingCommand | MarkCommand | BlockCommand | InsertCommand | 'undo' | 'redo'

export type ToolbarProps = {
  editor: Editor
  formattingState: FormattingState
  onCommand: (command: FormattingCommand) => void
  /** kept from scrolling while a dialog is open */
  scrollContainer?: RefObject<HTMLDivElement | null>
} & Pick<RichEditorProps, 'imageAssetDirectory' | 'imageAssetNoteId'>
