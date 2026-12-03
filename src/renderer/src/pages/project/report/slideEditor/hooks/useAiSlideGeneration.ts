/**
 * React hook for AI slide generation
 * Wraps the AI service and template mapper into a simple hook
 */
import { useCallback, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'

import { generateSlides } from '../ai/aiSlideService'
import type { AISlideGenerationOptions } from '../ai/aiSlideTypes'
import { mapAISlidesToSlides } from '../ai/slideTemplateMapper'
import { useHistoryStore } from '../historyStore'
import { useSlideDataStore } from '../slideDataStore'

export interface UseAiSlideGenerationReturn {
  generating: boolean
  progress: string
  error: string | null
  generate: (options: AISlideGenerationOptions, templateId?: string) => Promise<void>
  cancel: () => void
}

export function useAiSlideGeneration(): UseAiSlideGenerationReturn {
  const { id } = useParams<{ id: string }>()
  const [generating, setGenerating] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState<string | null>(null)
  const cancelledRef = useRef(false)

  const generate = useCallback(
    async (options: AISlideGenerationOptions, templateId?: string) => {
      setGenerating(true)
      setProgress('')
      setError(null)
      cancelledRef.current = false

      try {
        const result = await generateSlides(
          { ...options, projectId: id },
          {
            onProgress: (text) => {
              if (!cancelledRef.current) {
                setProgress(text.slice(-200)) // Show last 200 chars as progress
              }
            },
            onError: (err) => {
              if (!cancelledRef.current) {
                setError(err.message)
              }
            }
          }
        )

        if (cancelledRef.current) return

        const { slides, theme } = mapAISlidesToSlides(result, templateId)

        // Save snapshot before replacing
        useHistoryStore.getState().pushSnapshot()

        // Set slides and theme in store
        const store = useSlideDataStore.getState()
        store.setSlides(slides, theme)
        store.updateSlideIndex(0)
      } catch (err) {
        if (!cancelledRef.current) {
          setError(err instanceof Error ? err.message : String(err))
        }
      } finally {
        if (!cancelledRef.current) {
          setGenerating(false)
          setProgress('')
        }
      }
    },
    [id]
  )

  const cancel = useCallback(() => {
    cancelledRef.current = true
    setGenerating(false)
    setProgress('')
  }, [])

  return { generating, progress, error, generate, cancel }
}
