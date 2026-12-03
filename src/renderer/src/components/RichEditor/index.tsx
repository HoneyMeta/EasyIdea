/**
 * The rich (WYSIWYG) markdown editor of notes: toolbar, the editable document with a "+" handle (opens
 * the slash menu) and a drag handle beside the block under the pointer, the table row/column menu and
 * the link editor.
 */
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  DotsSixVertical,
  type Icon,
  Plus,
  Trash
} from '@phosphor-icons/react'
import DragHandle from '@tiptap/extension-drag-handle-react'
import { EditorContent } from '@tiptap/react'
import { Tooltip } from 'antd'
import { t } from 'i18next'
import { useCallback, useRef, useState } from 'react'

import Scrollbar from '../Scrollbar'
import { ActionMenu, type ActionMenuItem } from './components/ActionMenu'
import LinkEditor from './components/LinkEditor'
import PlusButton from './components/PlusButton'
import { runFormattingCommand } from './formatting'
import { EditorContent as EditorArea, RichEditorWrapper } from './styles'
import { Toolbar } from './Toolbar'
import type { FormattingCommand, RichEditorProps } from './types'
import { type TableMenuRequest, useNoteEditor } from './useNoteEditor'

/** Icons of the table menu entries, by action id. */
const TABLE_ACTION_ICONS: Record<string, Icon> = {
  insertRowBefore: ArrowUp,
  insertColumnBefore: ArrowLeft,
  insertRowAfter: ArrowDown,
  insertColumnAfter: ArrowRight,
  deleteRow: Trash,
  deleteColumn: Trash,
  deleteTable: Trash
}

type TableMenu = { show: boolean; position: { x: number; y: number }; items: ActionMenuItem[] }

const NO_TABLE_MENU: TableMenu = { show: false, position: { x: 0, y: 0 }, items: [] }

/** The editor's text size, as the `--editor-font-size` variable. */
const FONT_SIZE = 16

function menuItems({ actions }: TableMenuRequest): ActionMenuItem[] {
  return actions.map(({ id, label, danger, action }, index) => {
    const Glyph = TABLE_ACTION_ICONS[id]
    return { key: String(index), label, icon: Glyph ? <Glyph size={16} /> : undefined, danger, onClick: action }
  })
}

const RichEditor = (props: RichEditorProps) => {
  const { editable = true, showToolbar = true, isFullWidth = false, className = '' } = props
  const { imageAssetDirectory, imageAssetNoteId } = props
  const scrollContainer = useRef<HTMLDivElement | null>(null)
  const [tableMenu, setTableMenu] = useState<TableMenu>(NO_TABLE_MENU)

  const { editor, formattingState, linkEditor } = useNoteEditor({
    initialContent: props.initialContent ?? '',
    placeholder: props.placeholder ?? t('richEditor.placeholder'),
    onChange: props.onMarkdownChange,
    editable,
    imageAssetDirectory,
    imageAssetNoteId,
    onShowTableActionMenu: (request) =>
      setTableMenu({ show: true, position: request.position, items: menuItems(request) })
  })

  const closeTableMenu = useCallback(() => setTableMenu(NO_TABLE_MENU), [])

  // the "+" handle opens the slash menu in the paragraph it inserted
  const openSlashMenu = useCallback(
    (event: MouseEvent) => {
      event.preventDefault()
      event.stopPropagation()
      setTimeout(() => editor && !editor.isDestroyed && editor.commands.insertContent('/'), 10)
    },
    [editor]
  )

  // a finished drag leaves the handle without the draggable attribute
  const endDrag = useCallback((event: DragEvent) => {
    const handle = event.target as HTMLElement | null
    if (handle?.classList.contains('drag-handle')) handle.removeAttribute('draggable')
  }, [])

  const command = useCallback((name: FormattingCommand) => editor && runFormattingCommand(editor, name), [editor])
  const toolbar = {
    editor,
    formattingState,
    onCommand: command,
    scrollContainer,
    imageAssetDirectory,
    imageAssetNoteId
  }

  return (
    <RichEditorWrapper className={`rich-editor-wrapper ${className}`} $isFullWidth={isFullWidth} $fontSize={FONT_SIZE}>
      {showToolbar && <Toolbar {...toolbar} />}
      <Scrollbar ref={scrollContainer} style={{ flex: 1, display: 'flex' }}>
        <EditorArea>
          <PlusButton editor={editor} onElementClick={openSlashMenu}>
            <Tooltip title={t('richEditor.plusButton')}>
              <Plus />
            </Tooltip>
          </PlusButton>
          <DragHandle editor={editor} onElementDragEnd={endDrag}>
            <Tooltip title={t('richEditor.dragHandle')}>
              <DotsSixVertical />
            </Tooltip>
          </DragHandle>
          <EditorContent editor={editor} style={{ minHeight: '100%' }} />
        </EditorArea>
      </Scrollbar>
      <ActionMenu {...tableMenu} onClose={closeTableMenu} />
      <LinkEditor {...linkEditor} />
    </RichEditorWrapper>
  )
}

RichEditor.displayName = 'RichEditor'

export default RichEditor
