/**
 * <DocxEditor>: in-house Word (.docx) editor (replaces the ONLYOFFICE webview).
 *
 * Usage: <DocxEditor ref={sessionRef} engine={adapter} bytes={fileBytes} onSave={writeFile} onEvent={...} />
 * The ref exposes the DocxEditorSession API (see session.ts) for the workbench and AI tools.
 */
import { NodeSelection } from '@tiptap/pm/state'
import { addColumnAfter, addRowAfter, deleteColumn, deleteRow, mergeCells, splitCell } from '@tiptap/pm/tables'
import type { MenuProps } from 'antd'
import { Button, Dropdown, Empty, Spin } from 'antd'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, Ref } from 'react'
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'

import * as cmd from './commands'
import { AI_AUTHOR, DocxEditorController } from './controller'
import type { DocxEngineAdapter, ReviewTargetMeta } from './engine/types'
import { columnLayout, type PageBox } from './pagination'
import type { DocxEditorEvent, DocxEditorSession, DocxSelectionContext, SpecialCommentAction } from './session'
import CommentsRail, { RAIL_MIN_WIDTH, RAIL_WIDTH } from './ui/CommentsRail'
import {
  CaptionDialog,
  EquationDialog,
  HyperlinkDialog,
  InsertTableDialog,
  PageSetupDialog,
  ParagraphDialog,
  StoryEditorModal,
  type StoryEditRequest,
  SymbolDialog,
  TextPromptDialog
} from './ui/Dialogs'
import { VirtualPages } from './ui/PageLayer'
import { FindBar, NavigationPane, StatusBar } from './ui/Panels'
import Ribbon, { type RibbonDialog } from './ui/Ribbon'
import { Body, EditorHost, EditorRoot, Overlay, OverlayPanel, Scroller, Stage, ZoomBox } from './ui/styles'
import { useEditorVersion, useT } from './ui/useEditorState'
import { themeFontVars } from './units'

export interface DocxEditorProps {
  engine: DocxEngineAdapter<any>
  /** Document bytes; a new array reopens the editor. */
  bytes: Uint8Array | null
  author?: string
  readOnly?: boolean
  /** Whether this editor is the visible tab (keyboard shortcuts only act when active). */
  active?: boolean
  /** Show the context-menu items that hand text to the host's AI assistant (default true). */
  aiActions?: boolean
  onEvent?(event: DocxEditorEvent): void
  /** Receives the saved package bytes (Ctrl/Cmd+S, ribbon save, session.save()). */
  onSave?(bytes: Uint8Array): Promise<void> | void
  /** Let the editor execute accept/reject/ignore of special comment cards itself (default true). */
  handleSpecialActions?: boolean
  /** Host image picker (Electron dialog); defaults to a file input. */
  pickImage?(): Promise<{ bytes: Uint8Array; contentType: string } | null>
  /** Shown on the freeze overlay when provided. */
  onForceUnlock?(): void
  onReload?(): void
  onOpenExternally?(): void
  className?: string
}

export interface DocxEditorHandle extends DocxEditorSession {
  readonly controller: DocxEditorController | null
}

const SESSION_METHODS: Array<keyof DocxEditorSession> = [
  'save',
  'isDirty',
  'isReady',
  'flush',
  'getPlainText',
  'getOutline',
  'getParagraphs',
  'getSelectionContext',
  'selectRange',
  'focus',
  'scrollToParaId',
  'captureViewport',
  'restoreViewport',
  'resolvePage',
  'getPageCount',
  'freeze',
  'unfreeze',
  'isFrozen',
  'runAction',
  'batch',
  'listTargets',
  'createTargetFromSelection',
  'createTargetFromRange',
  'updateTarget',
  'selectTarget',
  'proposeReplacement',
  'acceptTarget',
  'rejectTarget',
  'clearTarget',
  'acceptAllTargets',
  'rejectAllTargets',
  'listComments',
  'addComment',
  'replyComment',
  'resolveComment',
  'deleteComment',
  'setTrackChanges',
  'isTrackingChanges',
  'acceptAllRevisions',
  'rejectAllRevisions',
  'setReviewDisplay',
  'showComments',
  'insertImage',
  'replaceSelectedImage',
  'insertEquation',
  'find',
  'replaceAll',
  'subscribe'
]

function bytesToDataUrl(bytes: Uint8Array, contentType: string): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return `data:${contentType};base64,${btoa(binary)}`
}

function pickImageWithInput(): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/png,image/jpeg,image/gif,image/bmp,image/svg+xml,image/webp'
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file) return resolve(null)
      resolve({ bytes: new Uint8Array(await file.arrayBuffer()), contentType: file.type || 'image/png' })
    }
    input.click()
  })
}

export function DocxEditor({ ref, ...props }: DocxEditorProps & { ref?: Ref<DocxEditorHandle> }) {
  const {
    engine,
    bytes,
    author = 'EasyIdea',
    readOnly = false,
    active = true,
    aiActions = true,
    onEvent,
    onSave,
    handleSpecialActions = true,
    pickImage,
    onForceUnlock,
    onReload,
    onOpenExternally,
    className
  } = props
  const T = useT()
  const [controller, setController] = useState<DocxEditorController | null>(null)
  const [openError, setOpenError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const controllerRef = useRef<DocxEditorController | null>(null)
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const zoomBoxRef = useRef<HTMLDivElement | null>(null)
  const [scrollerSize, setScrollerSize] = useState({ width: 900, height: 700 })
  const [navOpen, setNavOpen] = useState(false)
  const [railOpen, setRailOpen] = useState(true)
  const [find, setFind] = useState<null | { replace: boolean }>(null)
  const [dialog, setDialog] = useState<RibbonDialog | null>(null)
  const [story, setStory] = useState<StoryEditRequest | null>(null)
  const [modelVersion, setModelVersion] = useState(0)
  const [pageSetupSection, setPageSetupSection] = useState(0)
  const eventRef = useRef(onEvent)
  eventRef.current = onEvent
  const saveRef = useRef(onSave)
  saveRef.current = onSave
  const version = useEditorVersion(controller)
  // side panels (rail, outline, status) render at lower priority than typing
  const deferredVersion = useDeferredValue(version)

  // ---- open / close
  useEffect(() => {
    if (!bytes) {
      setController(null)
      return
    }
    let cancelled = false
    let created: DocxEditorController | null = null
    setLoading(true)
    setOpenError(null)
    const timer = setTimeout(() => {
      try {
        created = new DocxEditorController({
          engine,
          bytes,
          author,
          t: (key, options) => T(key.replace(/^writing\.docxEditor\./, ''), options),
          onSave: (data) => saveRef.current?.(data)
        })
        if (cancelled) {
          created.destroy()
          return
        }
        created.subscribe((event) => eventRef.current?.(event))
        controllerRef.current = created
        setController(created)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        setOpenError(message)
        eventRef.current?.({ type: 'error', data: { message, detail: error } })
      } finally {
        if (!cancelled) setLoading(false)
      }
    }, 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
      if (created) created.destroy()
      if (controllerRef.current === created) controllerRef.current = null
    }
    // author/T changes must not reopen the document (that used to drop unsaved edits)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, bytes])

  useEffect(() => {
    if (controller) controller.author = author
  }, [controller, author])

  const mountHost = useCallback(
    (host: HTMLDivElement | null) => {
      if (host && controller && !controller.view) controller.mount(host)
    },
    [controller]
  )

  const setScroller = useCallback(
    (el: HTMLDivElement | null) => {
      scrollerRef.current = el
      if (controller) controller.scroller = el
    },
    [controller]
  )

  useEffect(() => {
    if (controller) controller.scroller = scrollerRef.current
  }, [controller])

  useLayoutEffect(() => {
    const el = scrollerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setScrollerSize({ width: el.clientWidth, height: el.clientHeight }))
    observer.observe(el)
    setScrollerSize({ width: el.clientWidth, height: el.clientHeight })
    return () => observer.disconnect()
  }, [controller])

  // ---- geometry
  // eslint-disable-next-line react-hooks/exhaustive-deps -- section geometry changes are signalled by version
  const geometries = useMemo(() => controller?.sectionGeometries() ?? [], [controller, version])
  const column = useMemo(
    () => (geometries.length ? columnLayout(geometries) : { contentLeft: 0, contentWidth: 600, width: 800 }),
    [geometries]
  )
  const pagination = controller?.pagination ?? null
  const stageWidth = pagination?.width ?? column.width
  const stageHeight = pagination?.height ?? geometries[0]?.height ?? 1123
  const hasCards = Boolean(
    controller && (controller.comments.length || controller.targets.some((target) => target.status !== 'accepted'))
  )
  const showRail = railOpen && hasCards
  // narrow editors (1280 px window with the chat open): the rail narrows first, then the page scales
  // below the usual 50 % fit minimum, so the cards' buttons and dates stay inside the visible area
  const railWidth = Math.max(
    RAIL_MIN_WIDTH,
    Math.min(RAIL_WIDTH, Math.floor(scrollerSize.width - 64 - stageWidth * 0.6))
  )
  const railSpace = showRail ? railWidth + 24 : 0
  const fitScale = Math.max(showRail ? 0.35 : 0.5, Math.min(2, (scrollerSize.width - 40 - railSpace) / stageWidth))
  const scale = controller?.fitWidth ? Math.min(fitScale, 1.25) : (controller?.zoom ?? 1)
  useEffect(() => {
    if (controller?.fitWidth) controller.zoom = scale
  }, [controller, scale])

  // ---- rail coordinates
  const yOf = useCallback(
    (pos: number): number | null => {
      const view = controller?.view
      const box = zoomBoxRef.current
      if (!view || !box) return null
      try {
        const coords = view.coordsAtPos(Math.min(pos, view.state.doc.content.size))
        return coords.top - box.getBoundingClientRect().top
      } catch {
        return null
      }
    },
    [controller]
  )

  // ---- actions
  const save = useCallback(async () => {
    if (!controller || readOnly) return false
    return controller.save()
  }, [controller, readOnly])

  const doPickImage = useCallback(async () => {
    if (!controller) return
    const picked = await (pickImage ?? pickImageWithInput)()
    if (picked) await controller.insertImage({ bytes: picked.bytes, contentType: picked.contentType })
  }, [controller, pickImage])

  const onSpecialAction = useCallback(
    (action: SpecialCommentAction, target: ReviewTargetMeta) => {
      if (!controller) return
      const handled = handleSpecialActions && (action === 'accept' || action === 'reject' || action === 'ignore')
      controller.emit('special-comment-action', {
        action,
        targetId: target.id,
        commentId: target.commentId,
        kind: target.kind
      })
      if (!handled) return
      if (action === 'accept') controller.acceptTarget(target.id)
      else if (action === 'reject') controller.rejectTarget(target.id)
      else controller.clearTarget(target.id)
    },
    [controller, handleSpecialActions]
  )

  const onEditStory = useCallback(
    (page: PageBox, kind: 'header' | 'footer') => {
      if (!controller || readOnly) return
      let storyId = kind === 'header' ? page.headerStory : page.footerStory
      if (!storyId) {
        controller.flush()
        const result = controller.engine.ensureHeaderFooter(controller.doc, page.sectionIndex, kind, page.variant)
        storyId = result.storyId
        controller.reloadModelParts()
      }
      setStory({
        kind,
        storyId,
        sectionIndex: page.sectionIndex,
        variant: page.variant,
        pageNumberText: page.pageNumberText
      })
    },
    [controller, readOnly]
  )

  // ---- stable callbacks and render keys (typing must not re-render the ribbon, panels, dialogs)
  const closeDialog = useCallback(() => setDialog(null), [])
  const openDialog = useCallback((next: RibbonDialog) => {
    const current = controllerRef.current
    if (next === 'pageSetup' && current) {
      setPageSetupSection(current.pagination?.pages[current.currentPageIndex()]?.sectionIndex ?? 0)
    }
    setDialog(next)
  }, [])
  const openFind = useCallback((replace: boolean) => setFind({ replace }), [])
  const pickImageAction = useCallback(() => void doPickImage(), [doPickImage])
  const toggleNav = useCallback(() => setNavOpen((value) => !value), [])
  const toggleRail = useCallback(() => setRailOpen((value) => !value), [])
  const saveAction = useCallback(() => void save(), [save])
  const ribbonKey = controller ? controller.ribbonKey() : ''
  const sideKey = controller
    ? `${controller.contentVersion}:${controller.reviewVersion}:${controller.commentsVisible}`
    : ''
  const statusKey = controller
    ? `${controller.contentVersion}:${controller.currentPageIndex()}:${controller.pageCount()}:${controller.saving}:${controller.isDirty()}:${controller.trackChanges}`
    : ''
  void deferredVersion

  const onEditNote = useCallback(
    (noteId: string) => {
      if (!readOnly) setStory({ kind: 'footnote', storyId: noteId })
    },
    [readOnly]
  )

  // pending UI requests raised inside the editor
  useEffect(() => {
    if (!controller?.pendingRequest) return
    const request = controller.pendingRequest
    controller.pendingRequest = null
    if (request === 'edit-equation') setDialog('equation')
  }, [controller, version])

  // ---- keyboard
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (!controller || !active) return
    const mod = event.ctrlKey || event.metaKey
    if (!mod || event.altKey) return
    const key = event.key.toLowerCase()
    if (key === 's') {
      event.preventDefault()
      event.stopPropagation()
      void save()
    } else if (key === 'f') {
      event.preventDefault()
      event.stopPropagation()
      setFind({ replace: false })
    } else if (key === 'h') {
      event.preventDefault()
      event.stopPropagation()
      setFind({ replace: true })
    } else if (key === 'p') {
      event.preventDefault()
    }
  }

  // ---- context menu
  const selectionFor = (source: string): DocxSelectionContext | null => controller?.getSelectionContext(source) ?? null

  const contextItems = (): MenuProps['items'] => {
    if (!controller) return []
    const state = controller.state
    const empty = state.selection.empty
    const imageSelected = state.selection instanceof NodeSelection && state.selection.node.attrs.kind === 'drawing'
    const inTable = Boolean(cmd.findTable(state))
    const items: NonNullable<MenuProps['items']> = [
      { key: 'cut', label: T('menu.cut'), disabled: empty || readOnly },
      { key: 'copy', label: T('menu.copy'), disabled: empty },
      { key: 'paste', label: T('menu.paste'), disabled: readOnly },
      { type: 'divider' },
      ...(aiActions
        ? ([
            { key: 'chat', label: T('menu.addToChat'), disabled: empty && !imageSelected },
            { key: 'polish', label: T('menu.aiPolish'), disabled: empty || readOnly },
            { key: 'plagiarism', label: T('menu.reducePlagiarism'), disabled: empty || readOnly },
            { key: 'ai_rate', label: T('menu.reduceAi'), disabled: empty || readOnly },
            { type: 'divider' }
          ] satisfies NonNullable<MenuProps['items']>)
        : []),
      { key: 'comment', label: T('ribbon.comment'), disabled: readOnly },
      { key: 'paragraph', label: T('ribbon.paragraphSettings'), disabled: readOnly }
    ]
    const mark = state.selection.$from
      .marks()
      .find((item) => item.type.name === 'insertion' || item.type.name === 'deletion')
    if (mark) {
      items.push(
        { type: 'divider' },
        { key: 'acceptRev', label: T('review.accept') },
        { key: 'rejectRev', label: T('review.reject') }
      )
    }
    if (state.selection.$from.marks().some((item) => item.type.name === 'link')) {
      items.push({ key: 'editLink', label: T('hyperlink.title') }, { key: 'removeLink', label: T('hyperlink.remove') })
    }
    if (inTable && !readOnly) {
      items.push(
        { type: 'divider' },
        { key: 'rowAfter', label: T('table.rowBelow') },
        { key: 'colAfter', label: T('table.colRight') },
        { key: 'deleteRow', label: T('table.deleteRow') },
        { key: 'deleteCol', label: T('table.deleteCol') },
        { key: 'merge', label: T('table.merge') },
        { key: 'split', label: T('table.split') }
      )
    }
    if (imageSelected && !readOnly) {
      items.push(
        { type: 'divider' },
        { key: 'replaceImage', label: T('menu.replaceImage') },
        {
          key: 'imageSize',
          label: T('menu.imageSize'),
          children: [25, 50, 75, 100].map((pct) => ({ key: `size-${pct}`, label: `${pct}%` }))
        }
      )
    }
    return items
  }

  const onContextAction: MenuProps['onClick'] = async ({ key }) => {
    if (!controller) return
    const view = controller.view
    switch (key) {
      case 'cut':
      case 'copy':
      case 'paste':
        view?.focus()
        document.execCommand(key)
        return
      case 'chat': {
        const context = selectionFor('context-menu')
        if (!context) return
        if (context.image?.mediaPart) {
          const media = controller.engine.getMedia(controller.doc, context.image.mediaPart)
          controller.emit('add-selection-to-chat', {
            ...context,
            mediaType: 'image',
            imageDataUrl: media ? bytesToDataUrl(media.bytes, media.contentType) : undefined
          })
        } else controller.emit('add-selection-to-chat', context)
        return
      }
      case 'polish':
      case 'plagiarism':
      case 'ai_rate': {
        const context = selectionFor('context-menu')
        if (context)
          controller.emit('create-selection-target', { kind: key, selection: context, source: 'context-menu' })
        return
      }
      case 'comment':
        setDialog('comment')
        return
      case 'paragraph':
        setDialog('paragraph')
        return
      case 'acceptRev':
        controller.resolveRevisionAtSelection(true)
        return
      case 'rejectRev':
        controller.resolveRevisionAtSelection(false)
        return
      case 'editLink':
        setDialog('hyperlink')
        return
      case 'removeLink':
        controller.run(cmd.setLink(null))
        return
      case 'rowAfter':
        controller.run(addRowAfter)
        return
      case 'colAfter':
        controller.run(addColumnAfter)
        return
      case 'deleteRow':
        controller.run(deleteRow)
        return
      case 'deleteCol':
        controller.run(deleteColumn)
        return
      case 'merge':
        controller.run(mergeCells)
        return
      case 'split':
        controller.run(splitCell)
        return
      case 'replaceImage': {
        const picked = await (pickImage ?? pickImageWithInput)()
        if (picked) await controller.replaceSelectedImage({ bytes: picked.bytes, contentType: picked.contentType })
        return
      }
      default:
        if (key.startsWith('size-')) {
          const pct = Number(key.slice(5)) / 100
          controller.resizeSelectedImage(column.contentWidth * pct)
        }
    }
  }

  // ---- imperative session handle
  useImperativeHandle(ref, () => {
    const handle: Record<string, unknown> = {}
    for (const name of SESSION_METHODS) {
      handle[name] = (...args: unknown[]) => {
        const current = controllerRef.current
        if (!current) {
          if (name === 'isReady' || name === 'isDirty' || name === 'isFrozen') return false
          if (name === 'subscribe') return () => undefined
          throw new Error('DOCX editor is not ready')
        }
        return (current[name] as (...params: unknown[]) => unknown).apply(current, args)
      }
    }
    Object.defineProperty(handle, 'controller', { get: () => controllerRef.current })
    return handle as unknown as DocxEditorHandle
  }, [])

  // ---- render
  if (openError) {
    return (
      <EditorRoot className={className}>
        <Overlay style={{ position: 'relative', flex: 1 }}>
          <OverlayPanel>
            <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 6 }}>{T('errors.openFailed')}</div>
            <div style={{ color: 'var(--color-text-2)', wordBreak: 'break-word' }}>{openError}</div>
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              {onReload && (
                <Button size="small" type="primary" onClick={onReload}>
                  {T('errors.reload')}
                </Button>
              )}
              {onOpenExternally && (
                <Button size="small" onClick={onOpenExternally}>
                  {T('errors.openExternally')}
                </Button>
              )}
            </div>
          </OverlayPanel>
        </Overlay>
      </EditorRoot>
    )
  }
  if (!controller) {
    return (
      <EditorRoot className={className}>
        <Overlay style={{ position: 'relative', flex: 1, background: 'transparent' }}>
          {loading || bytes ? (
            <Spin tip={T('status.opening')}>
              <div style={{ width: 160, height: 60 }} />
            </Spin>
          ) : (
            <Empty description={T('status.noDocument')} />
          )}
        </Overlay>
      </EditorRoot>
    )
  }

  const firstMargin = geometries[0]?.marginTop ?? 96
  return (
    <EditorRoot
      className={className}
      style={themeFontVars(controller.styles.themeFonts) as CSSProperties}
      onKeyDownCapture={onKeyDown}
      onMouseUp={() => controller.onMouseUp()}>
      <Ribbon
        controller={controller}
        version={ribbonKey}
        readOnly={readOnly}
        onDialog={openDialog}
        onFind={openFind}
        onPickImage={pickImageAction}
        navOpen={navOpen}
        onToggleNav={toggleNav}
        reviewOpen={railOpen}
        onToggleReview={toggleRail}
        onSave={saveAction}
      />
      <Body>
        {navOpen && <NavigationPane controller={controller} version={sideKey} onClose={toggleNav} />}
        <Dropdown menu={{ items: contextItems(), onClick: onContextAction }} trigger={['contextMenu']} destroyOnHidden>
          <Scroller ref={setScroller} $mode={controller.reviewDisplay}>
            <ZoomBox
              ref={zoomBoxRef}
              style={{ width: stageWidth * scale + railSpace, height: stageHeight * scale + 60 }}>
              <Stage style={{ width: stageWidth, height: stageHeight, transform: `scale(${scale})` }}>
                {pagination && (
                  <VirtualPages
                    controller={controller}
                    pagination={pagination}
                    scroller={scrollerRef.current}
                    scale={scale}
                    viewportHeight={scrollerSize.height}
                    modelVersion={modelVersion}
                    onEditStory={onEditStory}
                    onEditNote={onEditNote}
                  />
                )}
                <EditorHost
                  ref={mountHost}
                  style={{ left: column.contentLeft, top: firstMargin, width: column.contentWidth }}
                />
              </Stage>
              {showRail && (
                <div style={{ position: 'absolute', top: 0, left: stageWidth * scale + 16 }}>
                  <CommentsRail
                    controller={controller}
                    version={sideKey}
                    width={railWidth}
                    yOf={yOf}
                    onSpecialAction={onSpecialAction}
                  />
                </div>
              )}
            </ZoomBox>
          </Scroller>
        </Dropdown>
        {find && (
          <FindBar
            controller={controller}
            version={version}
            replace={find.replace}
            onClose={() => setFind(null)}
            onToggleReplace={() => setFind({ replace: !find.replace })}
          />
        )}
        {controller.frozen && (
          <Overlay>
            <OverlayPanel>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{T('freeze.title')}</div>
              <div style={{ color: 'var(--color-text-2)', marginTop: 4 }}>{T('freeze.description')}</div>
              {onForceUnlock && (
                <Button size="small" style={{ marginTop: 10 }} onClick={onForceUnlock}>
                  {T('freeze.unlock')}
                </Button>
              )}
            </OverlayPanel>
          </Overlay>
        )}
      </Body>
      <StatusBar controller={controller} version={statusKey} effectiveZoom={scale} scroller={scrollerRef.current} />

      {/* dialogs are mounted only while open: no render cost while typing */}
      {dialog === 'paragraph' && <ParagraphDialog controller={controller} open onClose={closeDialog} />}
      {dialog === 'pageSetup' && (
        <PageSetupDialog controller={controller} open sectionIndex={pageSetupSection} onClose={closeDialog} />
      )}
      {dialog === 'equation' && <EquationDialog controller={controller} open onClose={closeDialog} />}
      {dialog === 'hyperlink' && <HyperlinkDialog controller={controller} open onClose={closeDialog} />}
      {dialog === 'symbol' && <SymbolDialog controller={controller} open onClose={closeDialog} />}
      {dialog === 'insertTable' && <InsertTableDialog controller={controller} open onClose={closeDialog} />}
      {dialog === 'caption' && <CaptionDialog controller={controller} open onClose={closeDialog} />}
      {dialog === 'footnote' && (
        <TextPromptDialog
          open
          title={T('ribbon.footnote')}
          placeholder={T('footnote.placeholder')}
          onSubmit={(text) => controller.insertFootnote(text)}
          onClose={closeDialog}
        />
      )}
      {dialog === 'comment' && (
        <TextPromptDialog
          open
          title={T('ribbon.comment')}
          placeholder={T('comments.placeholder')}
          onSubmit={(text) => text && controller.addComment(text)}
          onClose={closeDialog}
        />
      )}
      <StoryEditorModal
        controller={controller}
        request={story}
        onClose={(changed) => {
          setStory(null)
          if (changed) {
            setModelVersion((value) => value + 1)
            controller.scheduleLayout(50)
          }
          controller.focus()
        }}
      />
    </EditorRoot>
  )
}

export { AI_AUTHOR }
export default DocxEditor
