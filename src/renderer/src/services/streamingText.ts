import type { Model } from '@renderer/types'

export type StreamingTextMode = 'cumulative'

export function getStreamingTextMode(_model?: Model): StreamingTextMode {
  return 'cumulative'
}

export function mergeStreamingText(previousText: string, incomingText: string, _model?: Model): string {
  if (!incomingText) {
    return previousText
  }

  return incomingText
}
