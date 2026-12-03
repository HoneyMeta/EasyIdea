import { db } from '@renderer/databases'
import type { MindMapNodeData } from '@renderer/pages/project/idea/components/MindMapNode'
import type { IdeaMap, Reference } from '@renderer/types/easyidea'
import type { Node } from '@xyflow/react'
import { v4 as uuid } from 'uuid'

import { lazyImportPdfReference, type ProgressCallback } from './ReferenceImportService'

const MAX_REFERENCE_TEXT_CHARS = 12_000
const MAX_REFERENCE_BACKED_TEXT_CHARS = 8_000

export type ReferenceBackedIdeaMode = 'interpret_literature' | 'paper_create' | 'deep_research'

function createRootNodes(rootLabel: string): Node<MindMapNodeData>[] {
  return [
    {
      id: 'root',
      type: 'rootNode',
      position: { x: 400, y: 50 },
      data: { label: rootLabel }
    }
  ]
}

function trimTitle(title: string, maxLength = 32): string {
  return title.length > maxLength ? `${title.slice(0, maxLength)}…` : title
}

async function readReferenceFullText(reference: Reference): Promise<string> {
  const parsedPath = reference.parsedMarkdownPath || reference.parsedTextPath
  if (parsedPath) {
    try {
      return await window.api.fs.readText(parsedPath)
    } catch {
      return reference.parsedText || ''
    }
  }

  if (reference.parsedText) {
    return reference.parsedText
  }

  return ''
}

export async function ensureLiteratureReferenceReady(params: {
  reference: Reference
  projectDataPath?: string
}): Promise<Reference> {
  const { reference } = params
  if ((reference.parsedMarkdownPath || reference.parsedTextPath || reference.parsedText) && reference.fullTextLength) {
    return reference
  }

  return reference
}

export async function prepareLiteratureInterpretationContext(params: {
  reference: Reference
  projectDataPath?: string
}): Promise<{ reference: Reference; context: string }> {
  const prepared = await prepareReferenceBackedIdeaContext({
    references: [params.reference],
    projectDataPath: params.projectDataPath,
    mode: 'interpret_literature',
    maxCharsPerReference: MAX_REFERENCE_TEXT_CHARS
  })
  const readyReference = prepared.references[0] || params.reference

  return {
    reference: readyReference,
    context: prepared.context
  }
}

function buildReferenceMetadataLines(reference: Reference, index: number): string[] {
  return [
    `### 文献 ${index + 1}`,
    `- 文献ID: ${reference.id}`,
    `- 标题: ${reference.title || '未命名文献'}`,
    reference.abstract ? `- 摘要: ${reference.abstract}` : '',
    reference.aiSummary ? `- AI摘要: ${reference.aiSummary}` : '',
    reference.venue ? `- 期刊/会议: ${reference.venue}` : '',
    reference.year ? `- 年份: ${reference.year}` : '',
    reference.doi ? `- DOI: ${reference.doi}` : '',
    reference.sourceUrl ? `- 来源: ${reference.sourceUrl}` : '',
    reference.pdfPath ? `- 本地PDF: ${reference.pdfPath}` : '',
    reference.parsedMarkdownPath || reference.parsedTextPath
      ? `- 本地Markdown: ${reference.parsedMarkdownPath || reference.parsedTextPath}`
      : ''
  ].filter(Boolean)
}

function buildReferenceBackedTaskIntro(mode: ReferenceBackedIdeaMode): string[] {
  if (mode === 'paper_create') {
    return [
      '【选择文献创造新论文任务】',
      '以下文献是本轮论文创造的重要参考。请先围绕这些文献的问题、方法、实验、局限和可延展点建立判断，再继续执行“论文创造”流程。',
      '指定文献必须作为证据台账的核心输入之一；后续仍需按 Skill 要求继续检索、加入、细读更多真实论文，不得只凭这几篇文献就完成验收。'
    ]
  }

  if (mode === 'deep_research') {
    return [
      '【选择文献深入研究任务】',
      '以下文献是本轮深入研究的重要参考。请先提取这些文献的研究问题、关键方法、实验设置、局限和可迁移空间，再按“深入研究”流程生成 2-3 个潜在论文思路。',
      '指定文献必须进入每个潜在思路的依据说明；仍需继续检索和细读补充论文，未读正文不得作为强证据。'
    ]
  }

  return [
    '【解读文献任务】',
    '请基于所选文献生成思维导图，至少覆盖：研究问题定义、核心方法、关键实验、主要结论、局限性、可延展研究点。',
    '优先把内容拆成真实导图节点，必要时使用多层结构，不要只输出一段总结。'
  ]
}

export async function prepareReferenceBackedIdeaContext(params: {
  references: Reference[]
  projectDataPath?: string
  mode: ReferenceBackedIdeaMode
  maxCharsPerReference?: number
}): Promise<{ references: Reference[]; context: string }> {
  const maxCharsPerReference = params.maxCharsPerReference ?? MAX_REFERENCE_BACKED_TEXT_CHARS
  const readyReferences: Reference[] = []
  const sections: string[] = []

  for (const [index, reference] of params.references.entries()) {
    const readyReference = await ensureLiteratureReferenceReady({
      reference,
      projectDataPath: params.projectDataPath
    })
    readyReferences.push(readyReference)

    const fullText = await readReferenceFullText(readyReference)
    const truncatedText = fullText ? fullText.slice(0, maxCharsPerReference) : ''
    sections.push(
      [
        ...buildReferenceMetadataLines(readyReference, index),
        truncatedText ? `\n【文献 ${index + 1} 全文节选】\n${truncatedText}` : ''
      ]
        .filter(Boolean)
        .join('\n')
    )
  }

  const context = [...buildReferenceBackedTaskIntro(params.mode), '', '## 指定文献', sections.join('\n\n')]
    .filter(Boolean)
    .join('\n')

  return {
    references: readyReferences,
    context
  }
}

export async function importPdfAsLiteratureReference(params: {
  projectId: string
  pdfPath: string
  projectDataPath?: string
  importance?: number
  onProgress?: ProgressCallback
}): Promise<Reference> {
  const { reference } = await lazyImportPdfReference({
    projectId: params.projectId,
    pdfPath: params.pdfPath,
    projectDataPath: params.projectDataPath,
    importance: params.importance ?? 10,
    onProgress: params.onProgress
  })

  return reference
}

export async function createLiteratureIdeaMap(params: {
  projectId: string
  reference: Reference
  projectName?: string
  existingMapCount?: number
}): Promise<IdeaMap> {
  const mapId = uuid()
  const rootLabel = params.reference.title || params.projectName || '文献解读'
  const initialNodes = createRootNodes(rootLabel)
  const title = `解读：${trimTitle(rootLabel) || `Map ${(params.existingMapCount || 0) + 1}`}`

  const newMap: IdeaMap = {
    id: mapId,
    projectId: params.projectId,
    title,
    nodesJson: JSON.stringify(initialNodes),
    edgesJson: '[]',
    mode: 'mindmap',
    referenceId: params.reference.id
  }

  await db.idea_maps.add(newMap)
  try {
    await window.api.ideamap.create({
      id: mapId,
      projectId: params.projectId,
      title,
      initialNodes: initialNodes as any,
      initialEdges: [],
      referenceId: params.reference.id
    })
  } catch {
    // ignore IPC persistence failures here; Dexie already has the map
  }

  return newMap
}
