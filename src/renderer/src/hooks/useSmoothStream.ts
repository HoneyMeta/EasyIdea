import { useCallback, useEffect, useRef } from 'react'

interface Options {
  /** Receives the whole text shown so far, on every step. */
  onUpdate: (text: string) => void
  /** Once true, whatever is still queued is shown at the next frame. */
  streamDone: boolean
  /** Minimum time between two steps, in ms. */
  minDelay?: number
  initialText?: string
}

/** Splits text into user-perceived characters (an emoji or a CJK character counts as one). */
const graphemes = new Intl.Segmenter([
  'en-US',
  'de-DE',
  'es-ES',
  'zh-CN',
  'zh-TW',
  'ja-JP',
  'ru-RU',
  'el-GR',
  'fr-FR',
  'pt-PT',
  'ro-RO'
])

/** Each step shows a fifth of what is queued (at least one character), so a long backlog catches up fast. */
const STEP_DIVISOR = 5

const cancelFrame = (frame: { current: number | null }) => {
  if (frame.current !== null) cancelAnimationFrame(frame.current)
  frame.current = null
}

/**
 * Types streamed text out smoothly: chunks are queued character by character and revealed on
 * animation frames. `addChunk` and `reset` keep their identity, and the latest `onUpdate` /
 * `streamDone` / `minDelay` are read through refs, so callers can pass inline callbacks and
 * use `reset` in effects without re-running them on every render.
 */
export function useSmoothStream({ onUpdate, streamDone, minDelay = 10, initialText = '' }: Options) {
  const queue = useRef<string[]>([])
  const shown = useRef(initialText)
  const frame = useRef<number | null>(null)
  const lastStep = useRef(0)

  const latest = useRef({ onUpdate, streamDone, minDelay })
  latest.current = { onUpdate, streamDone, minDelay }

  const step = useCallback((now: number) => {
    // null marks the loop as stopped; it is restarted by addChunk or a change of streamDone
    frame.current = null
    const { onUpdate: publish, streamDone: done, minDelay: wait } = latest.current

    if (queue.current.length === 0) {
      if (done) publish(shown.current)
      return
    }
    if (now - lastStep.current < wait) {
      frame.current = requestAnimationFrame(step)
      return
    }
    lastStep.current = now

    const count = done ? queue.current.length : Math.max(1, Math.floor(queue.current.length / STEP_DIVISOR))
    shown.current += queue.current.slice(0, count).join('')
    queue.current = queue.current.slice(count)
    publish(shown.current)

    if (queue.current.length > 0) frame.current = requestAnimationFrame(step)
  }, [])

  const run = useCallback(() => {
    frame.current ??= requestAnimationFrame(step)
  }, [step])

  const addChunk = useCallback(
    (chunk: string) => {
      for (const { segment } of graphemes.segment(chunk)) queue.current.push(segment)
      run()
    },
    [run]
  )

  const reset = useCallback((text = '') => {
    cancelFrame(frame)
    queue.current = []
    shown.current = text
    latest.current.onUpdate(text)
  }, [])

  // (re)start on mount and whenever streamDone flips, so the final text is flushed
  useEffect(() => {
    run()
    return () => cancelFrame(frame)
  }, [run, streamDone])

  return { addChunk, reset }
}
