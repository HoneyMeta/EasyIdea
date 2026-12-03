/** First-line keywords of the diagram types mermaid knows (lower case). */
const DIAGRAM_TYPES =
  /^(mindmap|graph|flowchart|sequencediagram|classdiagram|statediagram|erdiagram|journey|gantt|pie|gitgraph|timeline|quadrantchart|xychart-beta|block-beta|packet-beta|kanban|architecture-beta)\b/

/** A mind-map root, `root((label))`; the label ends at the first "))". */
const ROOT_NODE = /root\(\((.*?)\)\)/g

/** Brackets and quotes in a root label confuse mermaid's parser; they become spaces or go. */
const tidyRootLabel = (label: string) =>
  label
    .replace(/[()（）[\]{}]/g, ' ')
    .replace(/["'“”‘’]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Smooths over what models often get wrong in mind maps: brackets or quotes inside the root label, and a
 * root written without the `mindmap` line above it. The source is trimmed; other diagrams pass unchanged.
 */
export function fixMermaidSource(source: string): string {
  const fixed = String(source || '')
    .trim()
    .replace(ROOT_NODE, (_whole, label: string) => `root((${tidyRootLabel(label || '')}))`)
  if (!fixed) return ''

  const firstLine = (fixed.split(/\r?\n/, 1)[0] ?? '').trim().toLowerCase()
  if (!DIAGRAM_TYPES.test(firstLine) && /^root\s*\(\(/.test(firstLine)) return `mindmap\n${fixed}`
  return fixed
}
