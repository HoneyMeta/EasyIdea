import type { DiagramPreviewProps } from '@renderer/components/Preview'
import { GraphvizPreview, MermaidPreview, PlantUmlPreview, SvgPreview } from '@renderer/components/Preview'
import type { ComponentType } from 'react'

/** Code-block languages drawn by a diagram preview, and the preview for each. */
const PREVIEWS = new Map<string, ComponentType<DiagramPreviewProps>>([
  ['mermaid', MermaidPreview],
  ['plantuml', PlantUmlPreview],
  ['svg', SvgPreview],
  ['dot', GraphvizPreview],
  ['graphviz', GraphvizPreview]
])

/** The preview component of a language, or undefined when its code is only shown as source. */
export const previewFor = (language: string) => PREVIEWS.get(language)
