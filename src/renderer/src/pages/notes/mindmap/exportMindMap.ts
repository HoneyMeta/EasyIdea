/**
 * Exports of a mind map: a PNG of the whole map (every tree, also the parts outside the view) and
 * a Markdown outline, both saved where the user chooses.
 */
import { type MindMapIndex, outlineMarkdown } from '@renderer/services/mindMap/tree'
import { getNodesBounds, getViewportForBounds, type Node } from '@xyflow/react'
import { toPng } from 'html-to-image'

/** A file name without characters the file systems refuse. */
export const safeFileName = (title: string) =>
  title
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'mindmap'

const PNG_PADDING = 40
const MAX_PNG_SIDE = 8000

/** The size of the picture and the viewport transform that fits every node into it. */
export function exportFrame(nodes: Node[]) {
  const bounds = getNodesBounds(nodes)
  const scale = Math.min(2, MAX_PNG_SIDE / Math.max(bounds.width + PNG_PADDING * 2, bounds.height + PNG_PADDING * 2, 1))
  const width = Math.round((bounds.width + PNG_PADDING * 2) * scale)
  const height = Math.round((bounds.height + PNG_PADDING * 2) * scale)
  const viewport = getViewportForBounds(bounds, width, height, scale, scale, PNG_PADDING / Math.max(width, height))
  return { width, height, viewport }
}

/** The map as a PNG data URL, drawn from the flow's viewport element. */
export async function renderMindMapPng(
  viewportElement: HTMLElement,
  nodes: Node[],
  background: string
): Promise<string> {
  const { width, height, viewport } = exportFrame(nodes)
  return toPng(viewportElement, {
    backgroundColor: background,
    width,
    height,
    style: {
      width: `${width}px`,
      height: `${height}px`,
      transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`
    }
  })
}

export async function saveMindMapPng(title: string, dataUrl: string) {
  await window.api.file.saveImage(safeFileName(title), dataUrl)
}

export async function saveMindMapMarkdown(title: string, index: MindMapIndex) {
  await window.api.file.save(`${safeFileName(title)}.md`, `${outlineMarkdown(index, title)}\n`, {
    filters: [{ name: 'Markdown', extensions: ['md'] }]
  })
}
