/**
 * What the notes page's AI panel is told about the open mind map: its outline as a Markdown list,
 * capped so a big daily map does not crowd out the conversation.
 */
import { loadNodes } from '@renderer/services/mindMap/store'
import { indexMindMap, outlineMarkdown } from '@renderer/services/mindMap/tree'
import type { MindMapNodeRecord } from '@renderer/types/mindMap'
import type { TFunction } from 'i18next'

/** Longest outline handed to the AI panel, in characters. */
export const MIND_MAP_CONTEXT_CHARS = 20000

export function mindMapContextFrom(nodes: readonly MindMapNodeRecord[], title: string, t: TFunction): string {
  return [
    `## ${t('mindMap.context.heading')}`,
    `- ${t('notesPage.context.title')}: ${title}`,
    t('mindMap.context.intro'),
    '',
    outlineMarkdown(indexMindMap(nodes), title, { maxChars: MIND_MAP_CONTEXT_CHARS })
  ].join('\n')
}

export async function mindMapContextPrompt(mapId: string, title: string, t: TFunction): Promise<string> {
  return mindMapContextFrom(await loadNodes(mapId), title, t)
}
