/**
 * The toolbar's view of the editor (which formats are on, which commands can run) and the formatting
 * commands it sends.
 */
import { loggerService } from '@logger'
import type { Editor } from '@tiptap/core'

import { FORMATTING_FLAGS, type FormattingCommand, type FormattingState } from './types'

const log = loggerService.withContext('RichEditor')

/** The heading levels the toolbar has buttons for. */
const HEADING_LEVELS = [1, 2, 3] as const

/** Everything off and unavailable: the state before the editor exists. */
export const NO_FORMATTING = Object.fromEntries(FORMATTING_FLAGS.map((flag) => [flag, false])) as FormattingState

export function readFormatting(editor: Editor | null): FormattingState {
  if (!editor || editor.isDestroyed) return NO_FORMATTING
  const on = (name: string, attrs?: Record<string, unknown>) => editor.isActive(name, attrs) ?? false
  const can = () => editor.can().chain()
  const headings = Object.fromEntries(HEADING_LEVELS.map((level) => [`isHeading${level}`, on('heading', { level })]))
  return {
    ...(headings as Pick<FormattingState, `isHeading${(typeof HEADING_LEVELS)[number]}`>),
    isBold: on('bold'),
    canBold: can().toggleBold().run(),
    isItalic: on('italic'),
    canItalic: can().toggleItalic().run(),
    isUnderline: on('underline'),
    canUnderline: can().toggleUnderline().run(),
    isStrike: on('strike'),
    canStrike: can().toggleStrike().run(),
    isCode: on('code'),
    canCode: can().toggleCode().run(),
    isParagraph: on('paragraph'),
    isBulletList: on('bulletList'),
    isOrderedList: on('orderedList'),
    isCodeBlock: on('codeBlock'),
    isBlockquote: on('blockquote'),
    isLink: on('enhancedLink') || on('link'),
    canLink: can().setEnhancedLink({ href: '' }).run(),
    canUnlink: can().unsetEnhancedLink().run(),
    canUndo: can().undo().run(),
    canRedo: can().redo().run(),
    isTable: on('table'),
    canTable: can().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
    canImage: can().setImage({ src: '' }).run(),
    isMath: on('blockMath'),
    isInlineMath: on('inlineMath'),
    // formulas can always be added
    canMath: true,
    isTaskList: on('taskList')
  }
}

const asUrl = (text: string) => (text.startsWith('http') ? text : `https://${text}`)

/**
 * The link button: removes the link under the caret; else links the selected text, or the whole
 * paragraph when nothing is selected, to itself as an address (https:// added); an empty paragraph
 * gets an empty link.
 */
function toggleLinkFromText(editor: Editor) {
  const chain = () => editor.chain().focus()
  const linkTo = (range: { from: number; to: number }, text: string) =>
    chain()
      .setTextSelection(range)
      .setEnhancedLink({ href: asUrl(text) })
      .run()
  const emptyLink = () => chain().toggleEnhancedLink({ href: '' }).run()

  if (editor.isActive('enhancedLink')) {
    chain().unsetEnhancedLink().run()
    return
  }
  const { from, to, $from } = editor.state.selection
  if (from !== to) {
    const selected = editor.state.doc.textBetween(from, to).trim()
    if (selected) linkTo({ from, to }, selected)
    return
  }
  const paragraph = $from.parent.textContent.trim()
  if (!paragraph) {
    emptyLink()
    return
  }
  try {
    linkTo({ from: $from.start(), to: $from.end() }, paragraph)
  } catch (error) {
    log.warn('Failed to set enhanced link:', error as Error)
    emptyLink()
  }
}

/** Runs a toolbar command. Images and formulas open their dialogs from the toolbar itself. */
export function runFormattingCommand(editor: Editor, command: FormattingCommand) {
  const chain = () => editor.chain().focus()
  if (command.startsWith('heading')) {
    const level = Number(command.slice('heading'.length)) as (typeof HEADING_LEVELS)[number]
    chain().toggleHeading({ level }).run()
    return
  }
  switch (command) {
    case 'bold':
      return void chain().toggleBold().run()
    case 'italic':
      return void chain().toggleItalic().run()
    case 'underline':
      return void chain().toggleUnderline().run()
    case 'strike':
      return void chain().toggleStrike().run()
    case 'code':
      return void chain().toggleCode().run()
    case 'paragraph':
      return void chain().setParagraph().run()
    case 'bulletList':
      return void chain().toggleBulletList().run()
    case 'orderedList':
      return void chain().toggleOrderedList().run()
    case 'codeBlock':
      return void chain().toggleCodeBlock().run()
    case 'blockquote':
      return void chain().toggleBlockquote().run()
    case 'taskList':
      return void chain().toggleTaskList().run()
    case 'undo':
      return void chain().undo().run()
    case 'redo':
      return void chain().redo().run()
    case 'table':
      return void chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
    case 'link':
      return toggleLinkFromText(editor)
    default:
      // image, blockMath, inlineMath: handled by the toolbar's dialogs
      return
  }
}
