/**
 * The TipTap editor behind the rich editor: it opens markdown, reports markdown after every change, and
 * handles pasting (plain text in code blocks, images saved with the note, text read as markdown). It
 * also keeps the state of the link editor and builds the table row/column menu.
 */
import 'katex/dist/katex.min.css'

import { loggerService } from '@logger'
import { useCodeStyle } from '@renderer/context/CodeStyleProvider'
import { saveImageFileToNoteAssets } from '@renderer/services/NoteAssetStorageService'
import { htmlToMarkdown, markdownToHtml } from '@renderer/utils/markdownConverter'
import type { Editor } from '@tiptap/core'
import { migrateMathStrings } from '@tiptap/extension-mathematics'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { useEditor, useEditorState } from '@tiptap/react'
import { t } from 'i18next'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { createNoteEditorExtensions } from './editorExtensions'
import { readFormatting } from './formatting'
import { compressImage, shouldCompressImage } from './helpers/imageUtils'
import type { RichEditorProps } from './types'

const log = loggerService.withContext('useRichEditor')

type Point = Record<'x' | 'y', number>
type LinkRange = { from: number; to: number }
type LinkAttrs = { href: string; text: string; title?: string }

export type TableMenuAction = { id: string; label: string; danger?: boolean; action: () => void }
export type TableMenuRequest = { type: 'row' | 'column'; index: number; position: Point; actions: TableMenuAction[] }

export type NoteEditorOptions = Pick<
  RichEditorProps,
  'initialContent' | 'placeholder' | 'editable' | 'imageAssetDirectory' | 'imageAssetNoteId'
> & { onChange?(markdown: string): void; onShowTableActionMenu?(request: TableMenuRequest): void }

type LinkEditorState = { show: boolean; position: Point; link: LinkAttrs; linkRange?: LinkRange }

const CLOSED_LINK: LinkEditorState = { show: false, position: { x: 0, y: 0 }, link: { href: '', text: '' } }

/** Notes longer than this do not jump to their end when they become editable. */
const LONG_NOTE_CHARS = 2000

const READ_ONLY_STYLE = 'user-select: text; -webkit-user-select: text; -moz-user-select: text; -ms-user-select: text;'

/** The pasted image as it will be saved: compressed when large (PNG stays PNG, others become JPEG). */
async function imageToSave(file: File): Promise<File> {
  if (!shouldCompressImage(file)) return file
  const png = file.type.includes('png')
  const sizes = { originalSize: file.size }
  log.info('Image needs compression, compressing...', { ...sizes, fileName: file.name })
  const smaller = await compressImage(file, {
    maxWidth: 1200,
    maxHeight: 1200,
    quality: 0.8,
    outputFormat: png ? 'png' : 'jpeg'
  })
  log.info('Image compressed successfully', {
    ...sizes,
    compressedSize: smaller.size,
    compressionRatio: `${(((file.size - smaller.size) / file.size) * 100).toFixed(1)}%`
  })
  if (smaller instanceof File) return smaller
  const base = file.name.replace(/\.[^.\\/]+$/g, '') || 'pasted-image'
  return new File([smaller], `${base}${png ? '.png' : '.jpg'}`, { type: smaller.type || file.type || 'image/png' })
}

/** Where a clicked formula is on screen: the box opens below its centre. */
function clickedFormulaBox(selector: string) {
  const target = window.event?.target
  if (!(target instanceof HTMLElement)) return undefined
  const rect = (target.closest(selector) ?? target).getBoundingClientRect()
  return { x: rect.left + rect.width / 2, y: rect.bottom, top: rect.top }
}

/** An editor that exists and has not been destroyed. */
const alive = (editor: Editor | null): editor is Editor => Boolean(editor && !editor.isDestroyed)

type Latest = { current: { options: NoteEditorOptions; editor: Editor | null } }

/** Handlers registered once with the editor; they read the current editor and options from `latest`. */
function editorHandlers(latest: Latest) {
  const showTableMenu = (type: 'row' | 'column', index: number, position?: Point) => {
    const editor = latest.current.editor
    if (!editor) return
    const row = type === 'row'
    const run = (apply: (chain: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>) => () =>
      void apply(editor.chain().focus()).run()
    const actions: TableMenuAction[] = [
      {
        id: row ? 'insertRowBefore' : 'insertColumnBefore',
        label: t(row ? 'richEditor.action.table.insertRowBefore' : 'richEditor.action.table.insertColumnBefore'),
        action: run((chain) => (row ? chain.addRowBefore() : chain.addColumnBefore()))
      },
      {
        id: row ? 'insertRowAfter' : 'insertColumnAfter',
        label: t(row ? 'richEditor.action.table.insertRowAfter' : 'richEditor.action.table.insertColumnAfter'),
        action: run((chain) => (row ? chain.addRowAfter() : chain.addColumnAfter()))
      },
      {
        id: row ? 'deleteRow' : 'deleteColumn',
        label: t(row ? 'richEditor.action.table.deleteRow' : 'richEditor.action.table.deleteColumn'),
        action: run((chain) => (row ? chain.deleteRow() : chain.deleteColumn()))
      },
      {
        id: 'deleteTable',
        label: t('richEditor.action.table.deleteTable'),
        danger: true,
        action: run((chain) => chain.deleteTable())
      }
    ]
    // without a trigger position the menu opens in the middle of the editor
    const box = editor.view.dom.getBoundingClientRect()
    const at = position ?? { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    latest.current.options.onShowTableActionMenu?.({ type, index, position: at, actions })
  }

  /** Clicking a formula opens the formula box on it; edits there replace the formula. */
  const onMathClick = (kind: 'block' | 'inline') => (node: ProseMirrorNode, pos: number) => {
    const detail = {
      defaultValue: (node.attrs.latex as string | undefined) || '',
      position: clickedFormulaBox(kind === 'block' ? '.math-display' : '.math-inline'),
      onSubmit: () => latest.current.editor?.commands.focus(),
      onFormulaChange: (latex: string) => {
        const chain = latest.current.editor?.chain().setNodeSelection(pos)
        if (kind === 'block') chain?.updateBlockMath({ latex }).run()
        else chain?.updateInlineMath({ latex }).run()
      }
    }
    window.dispatchEvent(new CustomEvent('openMathDialog', { detail }))
    return true
  }

  const pasteImage = async (file: File) => {
    try {
      const saved = await saveImageFileToNoteAssets({
        file: await imageToSave(file),
        assetDirectory: latest.current.options.imageAssetDirectory,
        noteId: latest.current.options.imageAssetNoteId
      })
      const editor = latest.current.editor
      if (editor && !editor.isDestroyed) editor.chain().focus().setImage({ src: saved.renderUri, alt: file.name }).run()
      log.info('Image pasted and saved to note assets', { filePath: saved.filePath, originalName: file.name })
    } catch (error) {
      log.error('Failed to handle image paste:', error as Error)
    }
  }

  const handlePaste = (view: EditorView, event: ClipboardEvent): boolean => {
    const { selection } = view.state,
      { $from } = selection
    const clipboard = event.clipboardData
    const text = clipboard?.getData('text/plain') ?? ''
    // code blocks take the text as it is
    if ($from.parent.type.name === 'codeBlock' && text) {
      view.dispatch(view.state.tr.insertText(text, selection.from, selection.to))
      return true
    }
    const image = Array.from(clipboard?.items || []).find((item) => item.type.startsWith('image/'))
    const file = image?.getAsFile()
    if (file) {
      void pasteImage(file)
      return true
    }
    if (!text) return false
    const pastedHtml = markdownToHtml(text)
    const lineStart = $from.parentOffset === 0
    const emptyParagraph = $from.parent.type.name === 'paragraph' && $from.parent.textContent === ''
    // inside a line, a first paragraph joins the line instead of splitting it
    const inserted = lineStart || emptyParagraph ? pastedHtml : pastedHtml.replace(/^<p>(.*?)<\/p>/s, '$1')
    latest.current.editor?.commands.insertContent(inserted)
    return true
  }

  return { showTableMenu, onMathClick, handlePaste }
}

export function useNoteEditor(options: NoteEditorOptions) {
  const { initialContent = '', placeholder = '', editable = true } = options
  const codeTheme = useCodeStyle().activeShikiTheme
  const [link, setLink] = useState<LinkEditorState>(CLOSED_LINK)
  // what callbacks registered once with the editor need to see now
  const latest = useRef({ options, editor: null as Editor | null })
  latest.current.options = options

  const onLinkHover = useCallback(
    (attrs: LinkAttrs, box: DOMRect, _element: HTMLElement, linkRange?: LinkRange) => {
      if (!editable) return
      // an empty address starts out as the link's text
      setLink({
        show: true,
        position: { x: box.left, y: box.top },
        link: { ...attrs, href: attrs.href || attrs.text || '' },
        linkRange
      })
    },
    [editable]
  )

  const handlers = useRef<ReturnType<typeof editorHandlers> | null>(null)
  handlers.current ??= editorHandlers(latest)
  const { showTableMenu, onMathClick, handlePaste } = handlers.current
  const extensions = useMemo(
    () =>
      createNoteEditorExtensions({
        placeholder,
        codeTheme,
        editable,
        onLinkHover,
        onLinkHoverEnd: () => {},
        onMathClick,
        onTableAction: showTableMenu
      }),
    // the editor is created once; later values only matter for a new editor
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [placeholder, codeTheme, onLinkHover]
  )

  const openingHtml = useMemo(() => (initialContent ? markdownToHtml(initialContent) : ''), [initialContent])

  const editor = useEditor({
    shouldRerenderOnTransaction: true,
    extensions,
    content: openingHtml,
    editable,
    editorProps: {
      handlePaste,
      attributes: { style: editable ? '' : READ_ONLY_STYLE, spellcheck: 'false' }
    },
    onUpdate: ({ editor: current }) => {
      try {
        latest.current.options.onChange?.(htmlToMarkdown(current.getHTML()))
      } catch (error) {
        log.error('Error converting HTML to markdown:', error as Error)
      }
    },
    onCreate: ({ editor: current }) => {
      migrateMathStrings(current)
      try {
        current.commands.focus('end')
      } catch (error) {
        log.warn('Could not set cursor to end:', error as Error)
      }
    }
  }) as Editor
  latest.current.editor = editor

  // switching to editable puts the caret at the end, except in long notes
  useEffect(() => {
    if (!alive(editor)) return
    editor.setEditable(editable)
    if (editable) {
      setTimeout(
        () => !editor.isDestroyed && editor.getText().length <= LONG_NOTE_CHARS && editor.commands.focus('end'),
        0
      )
    }
  }, [editor, editable])

  useEffect(() => () => void (editor && !editor.isDestroyed && editor.destroy()), [editor])

  const formattingState = useEditorState({ editor, selector: ({ editor: current }) => readFormatting(current) })

  const closeLink = useCallback(() => setLink(CLOSED_LINK), [])

  /** Replaces the link's text with `label` and points it at `href`. */
  const saveLink = useCallback(
    (href: string, label: string) => {
      const range = link.linkRange
      if (!alive(editor)) return
      if (range) {
        const labelled = { from: range.from, to: range.from + label.length }
        editor
          .chain()
          .focus()
          .setTextSelection(range)
          .insertContent(label)
          .setTextSelection(labelled)
          .setEnhancedLink({ href })
          .run()
      }
      setLink(CLOSED_LINK)
    },
    [editor, link.linkRange]
  )

  /** Removes the link over its known range, or the link mark around the caret. */
  const removeLink = useCallback(() => {
    if (!alive(editor)) return
    const range = link.linkRange
    if (range) {
      const mark = editor.schema.marks.enhancedLink || editor.schema.marks.link
      editor.view.dispatch(editor.state.tr.removeMark(range.from, range.to, mark))
    } else {
      editor.chain().focus().extendMarkRange('enhancedLink').unsetEnhancedLink().run()
    }
    setLink(CLOSED_LINK)
  }, [editor, link.linkRange])

  // the props of LinkEditor
  const linkEditor = { visible: link.show, position: link.position, link: link.link }
  return {
    editor,
    formattingState,
    linkEditor: { ...linkEditor, onSave: saveLink, onRemove: removeLink, onCancel: closeLink }
  }
}
