import { loggerService } from '@logger'
import { useTheme } from '@renderer/context/ThemeProvider'
import { ImagePreviewService } from '@renderer/services/ImagePreviewService'
import { download as saveUrl } from '@renderer/utils/download'
import { svgToPngBlob, svgToSvgBlob } from '@renderer/utils/image'
import type { RefObject } from 'react'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

const logger = loggerService.withContext('useDiagramActions')

const MIN_SCALE = 0.1
const MAX_SCALE = 3
const WHEEL_STEP = 0.1

interface View {
  x: number
  y: number
  scale: number
}

const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))

const isClear = (colour: string) => {
  const value = colour.trim().toLowerCase()
  return value === '' || value === 'transparent' || value === 'rgba(0, 0, 0, 0)'
}

export type DiagramActions = ReturnType<typeof useDiagramActions>

/**
 * Pan, zoom, copy, download and "open large" for the SVG a preview draws into the shadow root of `hostRef`.
 * The host also gets dragging with the left button and Ctrl/Cmd + wheel zoom. Copies, downloads and the
 * large view use the drawing without the on-screen pan and zoom; the files are named `<stem>-<time>.<ext>`.
 * A theme change puts the drawing back to where it started.
 */
export function useDiagramActions(hostRef: RefObject<HTMLDivElement | null>, stem: string) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const view = useRef<View>({ x: 0, y: 0, scale: 1 })

  const drawing = useCallback((): SVGElement | null => {
    const { current: host } = hostRef
    return host ? (host.shadowRoot ?? host).querySelector('svg') : null
  }, [hostRef])

  /** Where the drawing is on screen: read from its transform, which a drag may have moved. */
  const onScreen = useCallback((): { x: number; y: number } => {
    const transform = drawing()?.style.transform
    if (!transform || transform === 'none') return view.current
    const { m41: x, m42: y } = new DOMMatrix(transform)
    return { x, y }
  }, [drawing])

  const place = useCallback(
    (x: number, y: number, scale: number) => {
      const svg = drawing()
      if (!svg) return
      svg.style.transformOrigin = 'top left'
      svg.style.transform = `translate(${x}px, ${y}px) scale(${scale})`
    },
    [drawing]
  )

  /** Moves the drawing by (x, y), or to (x, y) with `to`. */
  const pan = useCallback(
    (x: number, y: number, to = false) => {
      const from = onScreen()
      Object.assign(view.current, to ? { x, y } : { x: from.x + x, y: from.y + y })
      place(view.current.x, view.current.y, view.current.scale)
    },
    [onScreen, place]
  )

  /** Scales the drawing by `step`, or to `step` with `to`; kept between 0.1 and 3. */
  const zoom = useCallback(
    (step: number, to = false) => {
      view.current.scale = clampScale(to ? step : view.current.scale + step)
      place(view.current.x, view.current.y, view.current.scale)
    },
    [place]
  )

  // dragging: the drawing follows the pointer; the position is kept when the button is released
  useEffect(() => {
    const { current: host } = hostRef
    if (!host) return
    let start = { x: 0, y: 0 }
    const follow = (event: MouseEvent) => {
      event.preventDefault()
      place(view.current.x + event.clientX - start.x, view.current.y + event.clientY - start.y, view.current.scale)
    }
    const release = (event: MouseEvent) => {
      document.removeEventListener('mousemove', follow)
      document.removeEventListener('mouseup', release)
      host.style.cursor = 'default'
      view.current.x += event.clientX - start.x
      view.current.y += event.clientY - start.y
    }
    const grab = (event: MouseEvent) => {
      if (event.button !== 0) return
      const from = onScreen()
      view.current.x = from.x
      view.current.y = from.y
      start = { x: event.clientX, y: event.clientY }
      host.style.cursor = 'grabbing'
      event.preventDefault()
      document.addEventListener('mousemove', follow)
      document.addEventListener('mouseup', release)
    }
    host.addEventListener('mousedown', grab)
    return () => {
      host.removeEventListener('mousedown', grab)
      document.removeEventListener('mousemove', follow)
      document.removeEventListener('mouseup', release)
    }
  }, [hostRef, onScreen, place])

  // Ctrl/Cmd + wheel zooms; the wheel alone keeps scrolling the page
  useEffect(() => {
    const { current: host } = hostRef
    if (!host) return
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.target || !host.contains(event.target as Node)) return
      zoom(event.deltaY < 0 ? WHEEL_STEP : -WHEEL_STEP)
    }
    host.addEventListener('wheel', onWheel, { passive: true })
    return () => host.removeEventListener('wheel', onWheel)
  }, [hostRef, zoom])

  useEffect(() => {
    pan(0, 0, true)
    zoom(1, true)
  }, [theme, pan, zoom])

  /** A copy of the drawing without the on-screen pan and zoom. */
  const unmoved = useCallback((): SVGElement | null => {
    const copy = drawing()?.cloneNode(true) as SVGElement | undefined
    if (!copy) return null
    copy.style.transform = ''
    copy.style.transformOrigin = ''
    return copy
  }, [drawing])

  /** The first non-transparent background around the preview, else the theme's page colour. */
  const surroundingBackground = useCallback(() => {
    for (let element: HTMLElement | null = hostRef.current; element; element = element.parentElement) {
      const colour = window.getComputedStyle(element).backgroundColor ?? ''
      if (!isClear(colour)) return colour
    }
    return theme === 'dark' ? 'rgb(15, 23, 42)' : 'rgb(255, 255, 255)'
  }, [hostRef, theme])

  /** Runs `job` on the unmoved drawing (nothing when there is none); a failure is logged and shown. */
  const withDrawing = useCallback(
    (what: string, failureKey: string, job: (svg: SVGElement) => Promise<void>) => async () => {
      const svg = unmoved()
      if (!svg) return
      try {
        await job(svg)
      } catch (failure) {
        logger.error(`${what} failed:`, failure as Error)
        window.toast.error(t(failureKey))
      }
    },
    [unmoved, t]
  )

  const copy = useMemo(
    () =>
      withDrawing('Copy', 'message.copy.failed', async (svg) => {
        const png = await svgToPngBlob(svg)
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
        window.toast.success(t('message.copy.success'))
      }),
    [withDrawing, t]
  )

  const download = useCallback(
    (format: 'svg' | 'png') =>
      withDrawing('Download', 'message.download.failed', async (svg) => {
        const stamp = Date.now()
        const file = format === 'svg' ? svgToSvgBlob(svg) : await svgToPngBlob(svg)
        const url = URL.createObjectURL(file)
        saveUrl(url, `${stem}-${stamp}.${format}`)
        URL.revokeObjectURL(url)
      })(),
    [withDrawing, stem]
  )

  /** Opens the drawing large in the image viewer, on the colour around the preview. */
  const openLarge = useMemo(
    () =>
      withDrawing('Dialog preview', 'message.dialog.failed', (svg) =>
        ImagePreviewService.show(svg, { format: 'png', scale: 4, backgroundColor: surroundingBackground() })
      ),
    [withDrawing, surroundingBackground]
  )

  return useMemo(() => ({ pan, zoom, copy, download, openLarge }), [pan, zoom, copy, download, openLarge])
}
