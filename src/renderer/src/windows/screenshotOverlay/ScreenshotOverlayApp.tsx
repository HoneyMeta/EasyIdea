/**
 * The capture overlay page: the frozen picture of one display, dimmed, where the user drags out a region,
 * moves it, pulls its edges and corners, and picks copy / ask AI / save / cancel from the toolbar or with
 * the keys (see overlayKeys.ts). Right click drops the selection, or leaves when there is none.
 *
 * No store, no antd: the main process sends the picture and the translated texts (getInit) and does the
 * cropping; the page only reports the action and the region as fractions of the page.
 */
import type { ScreenshotAction, ScreenshotOverlayInit } from '@shared/screenshot'
import { Copy, Download, Sparkles, X } from 'lucide-react'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { overlayKeyAction } from './overlayKeys'
import {
  type Box,
  boxFromPoints,
  CURSORS,
  type Handle,
  HANDLES,
  hitTest,
  isSelection,
  moveBox,
  pixelSizeLabel,
  placeSizeLabel,
  placeToolbar,
  type Point,
  resizeBox,
  type Size,
  toFractions
} from './selection'

type Drag =
  | { kind: 'create'; start: Point; started: boolean }
  | { kind: 'move'; start: Point; origin: Box }
  | { kind: 'resize'; start: Point; origin: Box; handle: Handle }

const SIZE_LABEL_HEIGHT = 22
/** Room the tooltips need above the toolbar. */
const TIP_ROOM = 40

const overlay = () => window.api.screenshot.overlay

function usePageSize(): Size {
  const [size, setSize] = useState<Size>({ width: window.innerWidth, height: window.innerHeight })
  useEffect(() => {
    const update = () => setSize({ width: window.innerWidth, height: window.innerHeight })
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return size
}

/** Asks the main process for the picture and decodes it before the page reports that it is ready. */
function useFrozenScreen() {
  const [init, setInit] = useState<ScreenshotOverlayInit | null>(null)
  const [imageUrl, setImageUrl] = useState<string | null>(null)

  useEffect(() => {
    let url: string | null = null
    let cancelled = false
    void overlay()
      .getInit()
      .then(async (data) => {
        if (!data || cancelled) return
        url = URL.createObjectURL(new Blob([data.image as BlobPart], { type: data.mime }))
        const picture = new Image()
        picture.src = url
        await picture.decode().catch(() => undefined)
        if (cancelled) return
        setInit(data)
        setImageUrl(url)
      })
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [])

  // the window is still hidden: timers run there, animation frames may not
  useEffect(() => {
    if (!imageUrl) return
    const timer = setTimeout(() => overlay().ready(), 0)
    return () => clearTimeout(timer)
  }, [imageUrl])

  return { init, imageUrl }
}

/** Class names of the toolbar: hidden while dragging, tooltips below the buttons near the top edge. */
const toolbarClass = (dragging: boolean, tipsBelow: boolean) =>
  ['shot-toolbar', dragging && 'shot-toolbar-hidden', tipsBelow && 'shot-tips-below'].filter(Boolean).join(' ')

export default function ScreenshotOverlayApp() {
  const { init, imageUrl } = useFrozenScreen()
  const page = usePageSize()
  const [box, setBox] = useState<Box | null>(null)
  const [dragging, setDragging] = useState(false)
  const [pointer, setPointer] = useState<Handle | 'inside' | 'outside'>('outside')
  const [toolbarSize, setToolbarSize] = useState<Size>({ width: 340, height: 64 })
  const dragRef = useRef<Drag | null>(null)
  const finishedRef = useRef(false)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const selection = isSelection(box) ? box : null

  const finish = useCallback(
    (action: ScreenshotAction) => {
      if (finishedRef.current) return
      if (action !== 'cancel' && !selection) return
      finishedRef.current = true
      overlay().finish(action === 'cancel' || !selection ? { action } : { action, rect: toFractions(selection, page) })
    },
    [page, selection]
  )

  // another display started a selection
  useEffect(
    () =>
      overlay().onReset(() => {
        dragRef.current = null
        setDragging(false)
        setBox(null)
      }),
    []
  )

  // the save dialog was cancelled: the selection is still here and can be used again
  useEffect(
    () =>
      overlay().onResume(() => {
        finishedRef.current = false
      }),
    []
  )

  useEffect(() => {
    if (!init) return
    const onKeyDown = (event: KeyboardEvent) => {
      const action = overlayKeyAction(event, { isMac: init.isMac, hasSelection: !!selection })
      if (!action) return
      event.preventDefault()
      event.stopPropagation()
      finish(action)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [finish, init, selection])

  // the toolbar's real size (it depends on the language) places it; measured once it is on screen
  const hasSelection = !!selection
  useLayoutEffect(() => {
    const element = toolbarRef.current
    if (!element) return
    const { width, height } = element.getBoundingClientRect()
    const measured = { width: Math.round(width), height: Math.round(height) }
    setToolbarSize((current) =>
      current.width === measured.width && current.height === measured.height ? current : measured
    )
  }, [hasSelection, init])

  const pointOf = (event: { clientX: number; clientY: number }): Point => ({ x: event.clientX, y: event.clientY })

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !init || finishedRef.current) return
    const point = pointOf(event)
    const hit = hitTest(selection, point)
    event.currentTarget.setPointerCapture(event.pointerId)
    if (hit === 'outside' || !selection) dragRef.current = { kind: 'create', start: point, started: false }
    else if (hit === 'inside') dragRef.current = { kind: 'move', start: point, origin: selection }
    else dragRef.current = { kind: 'resize', start: point, origin: selection, handle: hit }
    setDragging(true)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const point = pointOf(event)
    const drag = dragRef.current
    if (!drag) {
      setPointer(hitTest(selection, point))
      return
    }
    const dx = point.x - drag.start.x
    const dy = point.y - drag.start.y
    if (drag.kind === 'create') {
      const next = boxFromPoints(drag.start, point, page)
      if (!drag.started && isSelection(next)) {
        drag.started = true
        overlay().selectionStarted()
      }
      if (drag.started) setBox(next)
    } else if (drag.kind === 'move') {
      setBox(moveBox(drag.origin, dx, dy, page))
    } else {
      setBox(resizeBox(drag.origin, drag.handle, dx, dy, page))
    }
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
    dragRef.current = null
    setDragging(false)
    setPointer(hitTest(selection, pointOf(event)))
  }

  const onDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (hitTest(selection, pointOf(event)) === 'inside') finish('copy')
  }

  const onContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    if (dragRef.current) return
    if (selection) setBox(null)
    else finish('cancel')
  }

  if (!init || !imageUrl) return <div className="shot-root shot-loading" />

  const { labels } = init
  const cursor = CURSORS[dragging && dragRef.current?.kind === 'create' ? 'outside' : pointer]
  const toolbar = selection ? placeToolbar(selection, toolbarSize, page) : null
  const sizeLabel = selection ? placeSizeLabel(selection, SIZE_LABEL_HEIGHT) : null
  const picture = { width: init.pixelWidth, height: init.pixelHeight }

  return (
    <div
      className="shot-root"
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}>
      <img className="shot-picture" src={imageUrl} alt="" draggable={false} />
      {!selection && <div className="shot-dim" />}
      {!selection && !dragging && <div className="shot-start">{labels.start}</div>}

      {selection && (
        <div
          className="shot-selection"
          style={{ left: selection.x, top: selection.y, width: selection.width, height: selection.height }}>
          {!dragging && HANDLES.map((handle) => <span key={handle} className={`shot-handle shot-handle-${handle}`} />)}
        </div>
      )}

      {selection && sizeLabel && (
        <div className="shot-size" style={{ left: sizeLabel.x, top: sizeLabel.y }}>
          {pixelSizeLabel(selection, page, picture)}
        </div>
      )}

      {selection && toolbar && (
        <div
          ref={toolbarRef}
          className={toolbarClass(dragging, toolbar.y < TIP_ROOM)}
          style={{ left: toolbar.x, top: toolbar.y }}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.stopPropagation()}>
          <div className="shot-actions">
            <button type="button" data-tip={labels.copyTip} onClick={() => finish('copy')}>
              <Copy size={16} strokeWidth={1.8} />
              <span>{labels.copy}</span>
            </button>
            <button type="button" className="shot-primary" data-tip={labels.askTip} onClick={() => finish('ask')}>
              <Sparkles size={16} strokeWidth={1.8} />
              <span>{labels.ask}</span>
            </button>
            <button type="button" data-tip={labels.saveTip} onClick={() => finish('save')}>
              <Download size={16} strokeWidth={1.8} />
              <span>{labels.save}</span>
            </button>
            <span className="shot-separator" />
            <button
              type="button"
              className="shot-icon"
              data-tip={labels.cancelTip}
              aria-label={labels.cancel}
              onClick={() => finish('cancel')}>
              <X size={16} strokeWidth={1.8} />
            </button>
          </div>
          <div className="shot-hint">{labels.hint}</div>
        </div>
      )}
    </div>
  )
}
