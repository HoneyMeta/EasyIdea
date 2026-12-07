/**
 * "Ask AI" with a screenshot, for one chat input: starts a capture from the input's button and receives
 * the picture the user chose to ask about. The picture becomes an attachment, the input gets the focus
 * and its placeholder asks what to ask about the picture until the user types (or the picture is sent or
 * removed). Nothing is sent by itself.
 *
 * `surface: 'module'` is a ModuleChatPanel in the main window (registered so a shortcut capture can find
 * the panel on screen); `surface: 'claw'` is the Research Claw window.
 */
import { loggerService } from '@logger'
import {
  isElementShown,
  markScreenshotPanelActive,
  registerScreenshotPanel
} from '@renderer/services/screenshot/screenshotPanels'
import type { ScreenshotImage } from '@shared/screenshot'
import type { RefObject } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

const log = loggerService.withContext('useScreenshotAsk')

export interface ScreenshotAskOptions {
  surface: 'module' | 'claw'
  /** module: the panel's root element, to tell whether it is on screen */
  containerRef?: RefObject<HTMLElement | null>
  /** module: the panel is collapsed */
  hidden?: boolean
  /** the input's text */
  draft: string
  /** how many attachments the input holds */
  attachmentCount: number
  /** adds the picture to the input's attachments and focuses the input */
  onImage: (image: ScreenshotImage) => void | Promise<void>
}

const newPanelId = () =>
  `chat-panel-${typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : Math.random().toString(36).slice(2)}`

export function useScreenshotAsk({
  surface,
  containerRef,
  hidden,
  draft,
  attachmentCount,
  onImage
}: ScreenshotAskOptions) {
  const { t } = useTranslation()
  const panelIdRef = useRef<string>(newPanelId())
  const [asking, setAsking] = useState(false)
  const onImageRef = useRef(onImage)
  onImageRef.current = onImage
  const hiddenRef = useRef(hidden)
  hiddenRef.current = hidden

  const receive = useCallback(async (image: ScreenshotImage) => {
    try {
      await onImageRef.current(image)
      setAsking(true)
    } catch (error) {
      log.warn('Could not add the screenshot to the input', error as Error)
    }
  }, [])

  useEffect(() => {
    if (surface !== 'module') return
    return registerScreenshotPanel(panelIdRef.current, {
      isVisible: () => !hiddenRef.current && isElementShown(containerRef?.current),
      attach: (image) => void receive(image)
    })
  }, [containerRef, receive, surface])

  useEffect(() => {
    if (surface !== 'claw') return
    return window.api?.screenshot?.onAttach((payload) => {
      if (payload?.target === 'claw' && payload.image) void receive(payload.image)
    })
  }, [receive, surface])

  // the question placeholder lasts until the user types, or until an attachment goes (sent or removed)
  const previousCount = useRef(attachmentCount)
  useEffect(() => {
    const dropped = attachmentCount < previousCount.current
    previousCount.current = attachmentCount
    if (asking && (dropped || draft.trim().length > 0)) setAsking(false)
  }, [asking, attachmentCount, draft])

  // typing in a panel makes it the one a shortcut capture prefers when several are on screen
  useEffect(() => {
    if (surface === 'module' && draft) markScreenshotPanelActive(panelIdRef.current)
  }, [draft, surface])

  const start = useCallback(() => {
    const api = window.api?.screenshot
    if (!api) return
    if (surface === 'module') markScreenshotPanelActive(panelIdRef.current)
    const request =
      surface === 'claw' ? { origin: 'claw' as const } : { origin: 'panel' as const, panelId: panelIdRef.current }
    void api.start(request).catch((error) => log.warn('Could not start a screenshot', error as Error))
  }, [surface])

  return { start, placeholder: asking ? t('screenshot.ask_placeholder') : undefined }
}
