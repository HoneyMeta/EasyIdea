/**
 * The editor's commands: what the slash menu offers (type "/" at the start of a line) and, for those
 * with a toolbar group, the toolbar buttons. Titles and descriptions here are the fallback for the
 * `richEditor.commands.<id>.title|description` translations.
 */
import { autoUpdate, computePosition, flip, offset, shift, size } from '@floating-ui/dom'
import { loggerService } from '@logger'
import * as Icons from '@phosphor-icons/react'
import type { Editor } from '@tiptap/core'
import type { MentionNodeAttrs } from '@tiptap/extension-mention'
import { posToDOMRect, ReactRenderer } from '@tiptap/react'
import type { SuggestionOptions } from '@tiptap/suggestion'

import SlashMenu, { type SlashMenuHandle } from './SlashMenu'

const log = loggerService.withContext('RichEditor.Command')

export type ToolbarGroup = 'text' | 'formatting' | 'blocks' | 'media' | 'structure' | 'history'
export type CommandCategory = 'text' | 'lists' | 'blocks' | 'media' | 'structure' | 'special'

/** A command: what the menu shows and searches, and what it does; toolbar commands name their group. */
export type Command = { id: string; title: string; description: string; keywords: string[] } & {
  category: CommandCategory
  icon: Icons.Icon
  handler(editor: Editor): void
  /** shown in the toolbar, in this group, pressed as this formatting command */
  toolbarGroup?: ToolbarGroup
  formattingCommand?: string
}

type Chain = ReturnType<Editor['chain']>

function entry(
  [id, title, description]: [string, string, string],
  category: CommandCategory,
  icon: Icons.Icon,
  keywords: string[],
  apply: (chain: Chain) => Chain,
  toolbar?: [ToolbarGroup, string]
): Command {
  return {
    id,
    title,
    description,
    category,
    icon,
    keywords,
    handler: (editor) => void apply(editor.chain().focus()).run(),
    ...(toolbar ? { toolbarGroup: toolbar[0], formattingCommand: toolbar[1] } : {})
  }
}

const COMMANDS: Command[] = [
  entry(['bold', 'Bold', 'Make text bold'], 'text', Icons.TextB, ['bold', 'strong', 'b'], (c) => c.toggleBold(), [
    'formatting',
    'bold'
  ]),
  entry(
    ['italic', 'Italic', 'Make text italic'],
    'text',
    Icons.TextItalic,
    ['italic', 'emphasis', 'i'],
    (c) => c.toggleItalic(),
    ['formatting', 'italic']
  ),
  entry(
    ['underline', 'Underline', 'Underline text'],
    'text',
    Icons.TextUnderline,
    ['underline', 'u'],
    (c) => c.toggleUnderline(),
    ['formatting', 'underline']
  ),
  entry(
    ['strike', 'Strikethrough', 'Strike through text'],
    'text',
    Icons.TextStrikethrough,
    ['strikethrough', 'strike', 's'],
    (c) => c.toggleStrike(),
    ['formatting', 'strike']
  ),
  entry(
    ['inlineCode', 'Inline Code', 'Add inline code'],
    'special',
    Icons.Code,
    ['code', 'inline', 'monospace'],
    (c) => c.toggleCode(),
    ['formatting', 'code']
  ),
  entry(
    ['paragraph', 'Text', 'Start writing with plain text'],
    'text',
    Icons.TextT,
    ['text', 'paragraph', 'p'],
    (c) => c.setParagraph(),
    ['text', 'paragraph']
  ),
  entry(
    ['heading1', 'Heading 1', 'Big section heading'],
    'text',
    Icons.TextHOne,
    ['heading', 'h1', 'title', 'big'],
    (c) => c.toggleHeading({ level: 1 }),
    ['text', 'heading1']
  ),
  entry(
    ['heading2', 'Heading 2', 'Medium section heading'],
    'text',
    Icons.TextHTwo,
    ['heading', 'h2', 'subtitle', 'medium'],
    (c) => c.toggleHeading({ level: 2 }),
    ['text', 'heading2']
  ),
  entry(
    ['heading3', 'Heading 3', 'Small section heading'],
    'text',
    Icons.TextHThree,
    ['heading', 'h3', 'small'],
    (c) => c.toggleHeading({ level: 3 }),
    ['text', 'heading3']
  ),
  entry(
    ['bulletList', 'Bulleted list', 'Create a simple bulleted list'],
    'lists',
    Icons.List,
    ['bullet', 'list', 'ul', 'unordered'],
    (c) => c.toggleBulletList(),
    ['blocks', 'bulletList']
  ),
  entry(
    ['orderedList', 'Numbered list', 'Create a list with numbering'],
    'lists',
    Icons.ListNumbers,
    ['number', 'list', 'ol', 'ordered'],
    (c) => c.toggleOrderedList(),
    ['blocks', 'orderedList']
  ),
  entry(
    ['codeBlock', 'Code', 'Capture a code snippet'],
    'blocks',
    Icons.FileCode,
    ['code', 'block', 'snippet', 'programming'],
    (c) => c.toggleCodeBlock(),
    ['blocks', 'codeBlock']
  ),
  entry(
    ['blockquote', 'Quote', 'Capture a quote'],
    'blocks',
    Icons.Quotes,
    ['quote', 'blockquote', 'citation'],
    (c) => c.toggleBlockquote(),
    ['blocks', 'blockquote']
  ),
  entry(
    ['divider', 'Divider', 'Add a horizontal line'],
    'structure',
    Icons.Minus,
    ['divider', 'hr', 'line', 'separator'],
    (c) => c.setHorizontalRule()
  ),
  entry(
    ['image', 'Image', 'Insert an image'],
    'media',
    Icons.Image,
    ['image', 'img', 'picture', 'photo'],
    (c) => c.insertImagePlaceholder(),
    ['media', 'image']
  ),
  entry(
    ['link', 'Link', 'Add a link'],
    'special',
    Icons.Link,
    ['link', 'url', 'href'],
    (c) => c.setEnhancedLink({ href: '' }),
    ['media', 'link']
  ),
  entry(
    ['table', 'Table', 'Insert a table'],
    'structure',
    Icons.Table,
    ['table', 'grid', 'rows', 'columns'],
    (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }),
    ['structure', 'table']
  ),
  entry(
    ['taskList', 'Task List', 'Create a checklist'],
    'lists',
    Icons.CheckCircle,
    ['task', 'todo', 'checklist', 'checkbox'],
    (c) => c.toggleTaskList(),
    ['blocks', 'taskList']
  ),
  entry(['hardBreak', 'Line Break', 'Insert a line break'], 'structure', Icons.X, ['break', 'br', 'newline'], (c) =>
    c.setHardBreak()
  ),
  entry(
    ['inlineMath', 'Inline Equation', 'Insert inline equation'],
    'blocks',
    Icons.MathOperations,
    ['inline', 'math', 'formula', 'equation', 'latex'],
    (c) => c.insertMathPlaceholder({ mathType: 'inline' }),
    ['blocks', 'inlineMath']
  ),
  entry(
    ['blockMath', 'Math Formula', 'Insert mathematical formula'],
    'blocks',
    Icons.Calculator,
    ['math', 'formula', 'equation', 'latex'],
    (c) => c.insertMathPlaceholder({ mathType: 'block' }),
    ['blocks', 'blockMath']
  ),
  entry(
    ['undo', 'Undo', 'Undo last action'],
    'special',
    Icons.ArrowCounterClockwise,
    ['undo', 'revert'],
    (c) => c.undo(),
    ['history', 'undo']
  ),
  entry(['redo', 'Redo', 'Redo last action'], 'special', Icons.ArrowClockwise, ['redo', 'repeat'], (c) => c.redo(), [
    'history',
    'redo'
  ])
]

const byId = new Map(COMMANDS.map((command) => [command.id, command]))

/** The toolbar's commands of one group, in menu order. */
export const commandsInGroup = (group: ToolbarGroup) => COMMANDS.filter((command) => command.toolbarGroup === group)

/**
 * The commands whose title, description or keywords contain the query (case-insensitive): exact
 * titles first, then titles containing it, then the rest, each by title. No query: all, in menu order.
 */
export function filterCommands({ query = '' }: { query?: string } = {}): Command[] {
  if (!query) return [...COMMANDS]
  const term = query.toLowerCase().trim()
  const rank = (command: Command) => {
    const title = command.title.toLowerCase()
    return title === term ? 0 : title.includes(term) ? 1 : 2
  }
  return COMMANDS.filter((command) =>
    [command.title, command.description, ...command.keywords].join(' ').toLowerCase().includes(term)
  ).sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title))
}

/** The box of the selection, which the menu hangs from. */
const caretBox = (editor: Editor) => ({
  getBoundingClientRect: () => posToDOMRect(editor.view, editor.state.selection.from, editor.state.selection.to)
})

/** At most 320 x 400 and at least 240 wide, never past the window (16 px spare). */
const fitWindow = size({
  apply: ({ availableWidth, availableHeight, elements }) => {
    const { style } = elements.floating
    style.maxHeight = `${Math.min(400, availableHeight - 16)}px`
    style.maxWidth = `${Math.min(320, availableWidth - 16)}px`
    style.minWidth = '240px'
  }
})

/** Keeps the menu under the caret, flipped or shifted to stay inside the window. */
function placeMenu(editor: Editor, menu: HTMLElement) {
  const fallbackPlacements = ['top-start', 'bottom-end', 'top-end', 'bottom-start'] as const
  const middleware = [
    offset(4),
    flip({ fallbackPlacements: [...fallbackPlacements], padding: 8 }),
    shift({ padding: 8 }),
    fitWindow
  ]
  computePosition(caretBox(editor), menu, { placement: 'bottom-start', strategy: 'fixed', middleware })
    .then((spot) => {
      Object.assign(menu.style, {
        position: spot.strategy,
        left: `${spot.x}px`,
        top: `${spot.y}px`,
        width: 'max-content'
      })
      menu.setAttribute('data-placement', spot.placement)
    })
    .catch((error) => log.error('Error positioning command list:', error))
}

type SlashSuggestion = Omit<SuggestionOptions<Command, MentionNodeAttrs>, 'editor'>

/** The slash menu while it is open: the rendered list, and the positioning that follows the caret. */
function slashMenuLifecycle(): ReturnType<NonNullable<SlashSuggestion['render']>> {
  let menu: ReactRenderer<SlashMenuHandle, any> | undefined
  let stopFollowing: (() => void) | undefined
  const dismiss = () => {
    stopFollowing?.()
    stopFollowing = undefined
    menu?.destroy()
  }

  return {
    onStart(props) {
      if (!props?.items || !props.clientRect) {
        log.warn('Invalid props in command suggestion onStart')
        return
      }
      menu = new ReactRenderer(SlashMenu, { props, editor: props.editor })
      const element = menu.element as HTMLElement
      Object.assign(element.style, { zIndex: '1001' })
      document.body.append(element)
      stopFollowing = autoUpdate(caretBox(props.editor), element, () => placeMenu(props.editor, element))
      placeMenu(props.editor, element)
    },

    onUpdate(props) {
      if (!menu || !props?.items || !props.clientRect) return
      menu.updateProps(props)
      const element = menu.element as HTMLElement | null
      // the list may have changed size
      if (element) setTimeout(() => placeMenu(props.editor, element), 0)
    },

    onKeyDown({ event, view }) {
      if (menu?.ref?.onKeyDown?.(event)) return true
      const newline = event.key === 'Enter' && event.shiftKey
      if (!newline && event.key !== 'Escape') return false
      if (newline) event.preventDefault()
      dismiss()
      if (newline) view.dispatch(view.state.tr.insertText('\n'))
      return true
    },

    onExit() {
      stopFollowing?.()
      ;(menu?.element as HTMLElement | undefined)?.remove()
      menu?.destroy()
      menu = undefined
    }
  }
}

/** The slash menu as a TipTap suggestion (used through the Mention extension). */
export const commandSuggestion: SlashSuggestion = {
  char: '/',
  startOfLine: true,
  items: ({ query }) => {
    try {
      return filterCommands({ query })
    } catch (error) {
      log.error('Error filtering commands:', error as Error)
      return []
    }
  },
  // the typed "/query" goes, then the command runs
  command: (chosen) => {
    chosen.editor.chain().focus().deleteRange(chosen.range).run()
    const picked = chosen.props.id ? byId.get(chosen.props.id) : undefined
    picked?.handler(chosen.editor)
  },
  render: slashMenuLifecycle
}
