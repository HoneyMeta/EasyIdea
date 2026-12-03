/**
 * AI slide generation service
 * Calls EasyIdeaAiService to generate structured slide JSON
 */
import { getDefaultModel, getQuickModel } from '@renderer/services/AssistantService'
import { EasyIdeaAiService } from '@renderer/services/EasyIdeaAiService'
import { mergeStreamingText } from '@renderer/services/streamingText'
import type { Chunk } from '@renderer/types/chunk'
import { ChunkType } from '@renderer/types/chunk'
import { jsonrepair } from 'jsonrepair'

import { buildSlideGenerationPrompt } from './aiSlidePrompts'
import type { AISlideGenerationOptions, AISlideGenerationResult } from './aiSlideTypes'

export interface SlideGenerationCallbacks {
  onProgress?: (text: string) => void
  onComplete?: (result: AISlideGenerationResult) => void
  onError?: (error: Error) => void
}

/**
 * Parse AI response text into structured slide data
 * Handles partial JSON, markdown code blocks, and malformed output
 */
function parseAIResponse(text: string): AISlideGenerationResult {
  // Strip markdown code blocks if present
  let cleaned = text.trim()
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```\s*$/, '')
  }

  try {
    return JSON.parse(cleaned)
  } catch {
    // Try jsonrepair for malformed JSON
    try {
      const repaired = jsonrepair(cleaned)
      return JSON.parse(repaired)
    } catch {
      throw new Error('Failed to parse AI response as JSON')
    }
  }
}

/**
 * Generate slides using AI
 */
export async function generateSlides(
  options: AISlideGenerationOptions,
  callbacks?: SlideGenerationCallbacks
): Promise<AISlideGenerationResult> {
  const prompt = buildSlideGenerationPrompt(options)
  const model = getQuickModel() || getDefaultModel()
  let accumulated = ''

  const result = await EasyIdeaAiService.generate({
    systemPrompt: prompt,
    userPrompt: options.topic,
    projectId: options.projectId,
    moduleKey: 'report',
    stream: true,
    allowLegacyFallback: false,
    onChunk: (chunk: Chunk) => {
      if (chunk.type === ChunkType.TEXT_DELTA) {
        accumulated = mergeStreamingText(accumulated, chunk.text || '', model)
        callbacks?.onProgress?.(accumulated)
      }
    }
  })

  if (result.error) {
    callbacks?.onError?.(result.error)
    throw result.error
  }

  const text = result.text || accumulated
  const parsed = parseAIResponse(text)
  callbacks?.onComplete?.(parsed)
  return parsed
}
