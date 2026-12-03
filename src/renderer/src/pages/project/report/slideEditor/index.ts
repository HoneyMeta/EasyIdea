/**
 * Slide Editor - barrel export
 */

// Types
export type { SlideEditorProps } from './editor/SlideEditor'
export type { Slide, SlideElement, SlideTemplate, SlideTheme } from './types'

// Components
export { default as SlideEditor } from './editor/SlideEditor'
export { default as SlideRenderer } from './SlideRenderer'
export { default as ThumbnailSlide } from './ThumbnailSlide'

// Stores
export { useEditorStateStore } from './editorStateStore'
export { useHistoryStore } from './historyStore'
export { useSlideDataStore } from './slideDataStore'

// Hooks
export { useAiSlideGeneration } from './hooks/useAiSlideGeneration'
export { useCreateElement } from './hooks/useCreateElement'
export { useSlideExport } from './hooks/useSlideExport'
export { useSlideHandler } from './hooks/useSlideHandler'

// AI
export { generateSlides } from './ai/aiSlideService'
export type { AISlideGenerationOptions } from './ai/aiSlideTypes'
export type { SlideTemplateInfo } from './ai/slideTemplateMapper'
export { getTemplateContentBackground, mapAISlidesToSlides, SLIDE_TEMPLATES } from './ai/slideTemplateMapper'

// Utils
export { htmlSlidesToSlides } from './utils/htmlToSlides'
