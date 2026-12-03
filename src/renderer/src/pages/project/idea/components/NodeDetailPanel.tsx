/**
 * NodeDetailPanel - 节点详情面板，支持查看完整内容和编辑批注
 */
import {
  ArrowSquareOut,
  CheckCircle,
  DownloadSimple,
  FileText,
  FloppyDisk,
  PencilSimple,
  PlusCircle,
  X
} from '@phosphor-icons/react'
import { Button, Input } from 'antd'
import MarkdownIt from 'markdown-it'
import type { FC, MouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { renderMarkdownWithKatex } from '../../shared/renderMarkdownWithKatex'
import type { IdeaNodeBlock } from '../types/ideaBlocks'
import { normalizeIdeaText } from '../utils/normalizeIdeaText'
import type { IdeaRelatedPaper, MindMapNodeData } from './MindMapNode'

const md = new MarkdownIt({ html: true, breaks: true, linkify: true })

export interface IdeaPaperReferenceCandidate {
  title: string
  authors?: string[]
  year?: string
  venue?: string
  abstract?: string
  source?: string
  sourceUrl?: string
  pdfUrl?: string
  doi?: string
  citationCount?: number
  rawText?: string
}

const DOI_PATTERN = /\b10\.\d{4,9}\/[-._;()/:A-Z0-9]+\b/i
const URL_PATTERN = /https?:\/\/[^\s)\]}>"']+/i

function normalizeDoi(value?: string) {
  return String(value || '')
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .trim()
}

function doiToUrl(doi?: string) {
  const normalized = normalizeDoi(doi)
  return normalized ? `https://doi.org/${normalized}` : ''
}

function normalizeAuthors(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((author) => String(author || '').trim()).filter(Boolean)
  }

  return String(value || '')
    .split(/[;,]/)
    .map((author) => author.trim())
    .filter(Boolean)
}

function normalizePaperEntry(entry: string | IdeaRelatedPaper): IdeaPaperReferenceCandidate | null {
  if (typeof entry === 'string') {
    const rawText = entry.trim()
    if (!rawText) return null

    try {
      const parsed = JSON.parse(rawText) as IdeaRelatedPaper
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return normalizePaperEntry(parsed)
      }
    } catch {
      // Plain text reference; parse what we can without inventing metadata.
    }

    const sourceUrl = rawText.match(URL_PATTERN)?.[0] || ''
    const doi = normalizeDoi(rawText.match(DOI_PATTERN)?.[0] || '')
    const title =
      normalizeIdeaText(rawText)
        .replace(URL_PATTERN, '')
        .replace(DOI_PATTERN, '')
        .replace(/\bdoi\s*:\s*/i, '')
        .split('\n')[0]
        ?.trim()
        .replace(/[.;,\s]+$/, '') ||
      sourceUrl ||
      doi

    return {
      title,
      sourceUrl: sourceUrl || doiToUrl(doi),
      doi,
      rawText
    }
  }

  const title = String(entry.title || entry.name || entry.paperTitle || '').trim()
  const doi = normalizeDoi(String(entry.doi || entry.DOI || '').trim())
  const sourceUrl = String(entry.sourceUrl || entry.url || entry.link || '').trim() || doiToUrl(doi)
  const pdfUrl = String(entry.pdfUrl || entry.pdf || '').trim()
  const authors = normalizeAuthors(entry.authors)
  const year =
    typeof entry.year === 'number' && Number.isFinite(entry.year) ? String(entry.year) : String(entry.year || '').trim()
  const venue = String(entry.venue || entry.journal || entry.conference || '').trim()
  const abstract = String(entry.abstract || entry.summary || '').trim()
  const source = String(entry.source || '').trim()
  const citationCount =
    typeof entry.citationCount === 'number' && Number.isFinite(entry.citationCount) ? entry.citationCount : undefined

  if (!title && !sourceUrl && !pdfUrl && !doi) {
    return null
  }

  return {
    title: title || sourceUrl || pdfUrl || doi,
    authors,
    year,
    venue,
    abstract,
    source,
    sourceUrl,
    pdfUrl,
    doi,
    citationCount
  }
}

function getPaperKey(paper: IdeaPaperReferenceCandidate) {
  return (
    normalizeDoi(paper.doi).toLowerCase() ||
    String(paper.sourceUrl || paper.pdfUrl || '')
      .trim()
      .toLowerCase() ||
    paper.title.trim().toLowerCase()
  )
}

// 选区高亮矩形（视口坐标）——我们自己画的覆盖层，不依赖原生选区/焦点，松开鼠标后稳定保留
interface SelectionHighlightRect {
  left: number
  top: number
  width: number
  height: number
}
function computeSelectionRects(range: Range): SelectionHighlightRect[] {
  return Array.from(range.getClientRects())
    .map((r) => ({ left: r.left, top: r.top, width: r.width, height: r.height }))
    .filter((r) => r.width > 0.5 && r.height > 0.5)
}

export interface NodeDetailPanelProps {
  nodeId: string | null
  nodeData: MindMapNodeData | null
  selectedBlockPath?: IdeaNodeBlock[]
  onClose: () => void
  onSaveAnnotation: (nodeId: string, annotation: string) => void
  onSaveBlockAnnotation?: (nodeId: string, blockId: string, annotation: string) => void
  onEditNode: (nodeId: string) => void
  onEditBlock?: (nodeId: string, blockId: string) => void
  onPreviewMarkdown?: (nodeId: string, blockId?: string) => void
  onExportMarkdown?: (nodeId: string, blockId?: string) => void
  onAddPaperReference?: (paper: IdeaPaperReferenceCandidate) => Promise<boolean | void>
  isPaperReferenceAdded?: (paper: IdeaPaperReferenceCandidate) => boolean
  autoEditAnnotation?: boolean
  onAutoEditAnnotationHandled?: () => void
  /** 选中详情文字后「AI 解释」：切到对话并发给通用 AI 助手 */
  onAiExplainSelection?: (payload: NodeSelectionActionPayload) => void
  /** 选中详情文字后「整理成笔记」：让 AI 结构化整理并存入 EasyIdea 笔记 */
  onOrganizeSelectionNote?: (payload: NodeSelectionActionPayload) => void
}

export interface NodeSelectionActionPayload {
  nodeId: string | null
  nodeTitle: string
  /** 用户选中的部分 */
  selected: string
  /** 选区所在的整段（包含选中部分），便于 AI 理解上下文 */
  paragraph: string
}

export const NodeDetailPanel: FC<NodeDetailPanelProps> = ({
  nodeId,
  nodeData,
  selectedBlockPath,
  onClose,
  onSaveAnnotation,
  onSaveBlockAnnotation,
  onEditNode,
  onEditBlock,
  onPreviewMarkdown,
  onExportMarkdown,
  onAddPaperReference,
  isPaperReferenceAdded,
  autoEditAnnotation,
  onAutoEditAnnotationHandled,
  onAiExplainSelection,
  onOrganizeSelectionNote
}) => {
  const { t } = useTranslation()
  const [previewSrc, setPreviewSrc] = useState<string | null>(null)
  const previewOverlayRef = useRef<HTMLDivElement>(null)
  const [previewScale, setPreviewScale] = useState(1)
  const [previewOffset, setPreviewOffset] = useState({ x: 0, y: 0 })
  const previewDragRef = useRef<{ sx: number; sy: number; ox: number; oy: number; id: number } | null>(null)
  const scrollContentRef = useRef<HTMLDivElement>(null)
  const savedRangeRef = useRef<Range | null>(null)
  const [selectionMenu, setSelectionMenu] = useState<{ x: number; y: number; text: string; paragraph: string } | null>(
    null
  )
  const [selectionRects, setSelectionRects] = useState<SelectionHighlightRect[]>([])

  const refreshSelectionMenu = useCallback(() => {
    const selection = window.getSelection()
    const text = selection?.toString().trim() || ''
    const container = scrollContentRef.current
    if (!selection || selection.isCollapsed || !text || !container) {
      setSelectionMenu(null)
      savedRangeRef.current = null
      setSelectionRects([])
      return
    }
    const anchor = selection.anchorNode
    if (anchor && !container.contains(anchor instanceof Node ? anchor : null)) {
      setSelectionMenu(null)
      setSelectionRects([])
      return
    }
    const range = selection.getRangeAt(0)
    savedRangeRef.current = range.cloneRange()
    // 立即用自绘的覆盖矩形“锁住”选区视觉，鼠标松开/失焦后依然稳定保留
    setSelectionRects(computeSelectionRects(range))
    // 取选区所在「整段」文本（最近的块级祖先），便于把整段连同选中部分一起发给 AI
    let node: Node | null = range.commonAncestorContainer
    if (node && node.nodeType === Node.TEXT_NODE) node = node.parentElement
    const blockEl = node instanceof HTMLElement ? node.closest('p, li, td, blockquote, h1, h2, h3') : null
    const paragraph = (blockEl?.textContent || container.textContent || text).trim()
    const rect = range.getBoundingClientRect()
    // 用视口坐标 + position:fixed，避免被滚动容器(overflow)裁掉
    const x = Math.min(Math.max(rect.left + rect.width / 2, 90), window.innerWidth - 90)
    const y = Math.max(rect.top, 44)
    setSelectionMenu({ x, y, text, paragraph })
  }, [])

  // 图片放大：直接挂在 onMouseUp（这个事件一定会触发，不依赖 click 是否被吞）。点到图片就开预览，否则走选区逻辑。
  const handleScrollContentMouseUp = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const img = (event.target as HTMLElement)?.closest?.('img') as HTMLImageElement | null
      if (img?.src) {
        event.preventDefault()
        event.stopPropagation()
        setPreviewSrc(img.src)
        return
      }
      refreshSelectionMenu()
    },
    [refreshSelectionMenu]
  )

  const runSelectionAction = useCallback(
    (action: 'copy' | 'explain' | 'note') => {
      const menu = selectionMenu
      const text = menu?.text?.trim()
      if (!text) return
      const payload = { nodeId, nodeTitle: nodeData?.label || '', selected: text, paragraph: menu?.paragraph || text }
      if (action === 'copy') {
        void navigator.clipboard?.writeText(text)
      } else if (action === 'explain') {
        onAiExplainSelection?.(payload)
      } else {
        onOrganizeSelectionNote?.(payload)
      }
      setSelectionMenu(null)
      savedRangeRef.current = null
      setSelectionRects([])
      window.getSelection()?.removeAllRanges()
    },
    [selectionMenu, nodeId, nodeData?.label, onAiExplainSelection, onOrganizeSelectionNote]
  )

  // 菜单收起时一并清掉高亮覆盖层
  useEffect(() => {
    if (!selectionMenu) setSelectionRects([])
  }, [selectionMenu])

  // 点击别处收起菜单（菜单按钮 mousedown 已 stopPropagation，不会触达这里）
  useEffect(() => {
    if (!selectionMenu) return
    const dismiss = () => setSelectionMenu(null)
    document.addEventListener('mousedown', dismiss)
    return () => document.removeEventListener('mousedown', dismiss)
  }, [selectionMenu])
  // 图片大图预览开启时，支持 Esc 关闭；每次打开重置缩放/位移
  useEffect(() => {
    if (!previewSrc) return
    setPreviewScale(1)
    setPreviewOffset({ x: 0, y: 0 })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewSrc(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [previewSrc])

  // 滚轮缩放（用原生非 passive 监听才能 preventDefault 阻止背景滚动），以光标为中心缩放
  useEffect(() => {
    const el = previewOverlayRef.current
    if (!previewSrc || !el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12
      setPreviewScale((prev) => {
        const next = Math.min(8, Math.max(0.2, prev * factor))
        const ratio = next / prev
        // 让光标处保持锚定：以视口中心为原点，按缩放比例同步缩放当前位移
        setPreviewOffset((off) => ({
          x: (off.x + (e.clientX - window.innerWidth / 2)) * ratio - (e.clientX - window.innerWidth / 2),
          y: (off.y + (e.clientY - window.innerHeight / 2)) * ratio - (e.clientY - window.innerHeight / 2)
        }))
        return next
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [previewSrc])

  // 用 Pointer Events + setPointerCapture：保证 pointerup 一定回到图片上，且不会触发浏览器原生拖拽吞掉 mouseup
  const handlePreviewPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLImageElement>) => {
      event.stopPropagation()
      event.preventDefault()
      event.currentTarget.setPointerCapture?.(event.pointerId)
      previewDragRef.current = {
        sx: event.clientX,
        sy: event.clientY,
        ox: previewOffset.x,
        oy: previewOffset.y,
        id: event.pointerId
      }
    },
    [previewOffset.x, previewOffset.y]
  )
  const handlePreviewPointerMove = useCallback((event: ReactPointerEvent<HTMLImageElement>) => {
    const d = previewDragRef.current
    if (!d || d.id !== event.pointerId) return
    setPreviewOffset({ x: d.ox + (event.clientX - d.sx), y: d.oy + (event.clientY - d.sy) })
  }, [])
  const handlePreviewPointerUp = useCallback((event: ReactPointerEvent<HTMLImageElement>) => {
    const d = previewDragRef.current
    if (!d) return
    event.currentTarget.releasePointerCapture?.(d.id)
    previewDragRef.current = null
  }, [])

  // 兜底：原生捕获阶段监听，绕开任何会吞掉 click 的合成事件/stopPropagation
  useEffect(() => {
    const el = scrollContentRef.current
    if (!el) return
    const onClickCapture = (e: globalThis.MouseEvent) => {
      const img = (e.target as HTMLElement | null)?.closest?.('img') as HTMLImageElement | null
      if (img?.src) {
        e.preventDefault()
        e.stopPropagation()
        setPreviewSrc(img.src)
      }
    }
    el.addEventListener('click', onClickCapture, true)
    return () => el.removeEventListener('click', onClickCapture, true)
  }, [])

  const handleMarkdownClick = useCallback((event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    // 兼容 <img>（data-uri 结构图）与极少数内联 <svg> 的情况
    const img = target.closest('img') as HTMLImageElement | null
    if (img?.src) {
      event.stopPropagation()
      setPreviewSrc(img.src)
      return
    }
    const svg = target.closest('svg')
    if (svg) {
      event.stopPropagation()
      try {
        const xml = new XMLSerializer().serializeToString(svg)
        setPreviewSrc(`data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(xml)))}`)
      } catch {
        // ignore
      }
    }
  }, [])
  const [editingAnnotation, setEditingAnnotation] = useState(false)
  const [annotationText, setAnnotationText] = useState('')
  const [addingPaperKeys, setAddingPaperKeys] = useState<Set<string>>(() => new Set())
  const [addedPaperKeys, setAddedPaperKeys] = useState<Set<string>>(() => new Set())
  const selectedBlock = selectedBlockPath?.at(-1)

  useEffect(() => {
    setAnnotationText(normalizeIdeaText(selectedBlock ? selectedBlock.annotation : nodeData?.annotation))
    setEditingAnnotation(false)
  }, [nodeId, nodeData?.annotation, selectedBlock?.annotation, selectedBlock?.id])

  // Auto-enter annotation editing mode when triggered from node's annotate button
  useEffect(() => {
    if (autoEditAnnotation && nodeId) {
      setEditingAnnotation(true)
      onAutoEditAnnotationHandled?.()
    }
  }, [autoEditAnnotation, nodeId, onAutoEditAnnotationHandled])

  const normalizedLabel = useMemo(
    () => normalizeIdeaText(selectedBlock?.title || nodeData?.label),
    [nodeData?.label, selectedBlock?.title]
  )
  const normalizedDescription = useMemo(() => {
    if (selectedBlock) {
      return [selectedBlock.summary, selectedBlock.detail]
        .map((item) => normalizeIdeaText(item))
        .filter(Boolean)
        .join('\n\n')
    }
    return normalizeIdeaText(nodeData?.description)
  }, [nodeData?.description, selectedBlock])
  const normalizedAnnotation = useMemo(
    () => normalizeIdeaText(selectedBlock ? selectedBlock.annotation : nodeData?.annotation),
    [nodeData?.annotation, selectedBlock]
  )
  const labelHtml = useMemo(
    () => (normalizedLabel ? renderMarkdownWithKatex(md, normalizedLabel) : ''),
    [normalizedLabel]
  )
  const descHtml = useMemo(
    () => (normalizedDescription ? renderMarkdownWithKatex(md, normalizedDescription) : ''),
    [normalizedDescription]
  )
  const annotationHtml = useMemo(
    () => (normalizedAnnotation ? renderMarkdownWithKatex(md, normalizedAnnotation) : ''),
    [normalizedAnnotation]
  )
  const relatedPapers = useMemo(() => {
    const papers = (selectedBlock?.relatedPapers || nodeData?.relatedPapers || []) as NonNullable<
      MindMapNodeData['relatedPapers']
    >
    return papers.map(normalizePaperEntry).filter(Boolean) as IdeaPaperReferenceCandidate[]
  }, [nodeData?.relatedPapers, selectedBlock?.relatedPapers])

  const handleSaveAnnotation = useCallback(() => {
    if (nodeId) {
      const normalized = normalizeIdeaText(annotationText)
      if (selectedBlock) {
        onSaveBlockAnnotation?.(nodeId, selectedBlock.id, normalized)
      } else {
        onSaveAnnotation(nodeId, normalized)
      }
      setEditingAnnotation(false)
    }
  }, [nodeId, annotationText, onSaveAnnotation, onSaveBlockAnnotation, selectedBlock])

  const handleAddPaperReference = useCallback(
    async (paper: IdeaPaperReferenceCandidate) => {
      if (!onAddPaperReference) return

      const key = getPaperKey(paper)
      setAddingPaperKeys((current) => new Set(current).add(key))
      try {
        const result = await onAddPaperReference(paper)
        if (result !== false) {
          setAddedPaperKeys((current) => new Set(current).add(key))
        }
      } finally {
        setAddingPaperKeys((current) => {
          const next = new Set(current)
          next.delete(key)
          return next
        })
      }
    },
    [onAddPaperReference]
  )

  if (!nodeId || !nodeData) {
    return (
      <Container>
        <EmptyState>{t('idea.detailPanelEmpty', '选择节点查看详情')}</EmptyState>
      </Container>
    )
  }

  return (
    <Container>
      <Header>
        <HeaderTitle>
          <FileText size={16} />
          <span>
            {selectedBlock ? t('idea.detailPanelBlockDetail') : t('idea.emptyStateTabDetailTitle', '节点详情')}
          </span>
        </HeaderTitle>
        <HeaderActions>
          <ActionBtn
            onClick={() => {
              if (selectedBlock) onEditBlock?.(nodeId, selectedBlock.id)
              else onEditNode(nodeId)
            }}
            title={selectedBlock ? t('idea.detailPanelEditBlock') : t('idea.editNode', '编辑节点')}>
            <PencilSimple size={14} />
          </ActionBtn>
          <ActionBtn
            onClick={() => onPreviewMarkdown?.(nodeId, selectedBlock?.id)}
            title={t('idea.detailPanelReadMarkdown')}>
            <FileText size={14} />
          </ActionBtn>
          <ActionBtn
            onClick={() => onExportMarkdown?.(nodeId, selectedBlock?.id)}
            title={t('idea.detailPanelExportMarkdown')}>
            <DownloadSimple size={14} />
          </ActionBtn>
          <ActionBtn onClick={onClose} title={t('common.close', '关闭')}>
            <X size={14} />
          </ActionBtn>
        </HeaderActions>
      </Header>
      <ScrollContent
        ref={scrollContentRef}
        className="selectable"
        onMouseUp={handleScrollContentMouseUp}
        onKeyUp={refreshSelectionMenu}
        onScroll={() => setSelectionMenu(null)}>
        {/* 选区高亮/菜单用 portal 渲染到 body，避免被带 transform/overflow 的祖先(侧栏/Tab容器)困住坐标系 */}
        {createPortal(
          <>
            {selectionRects.map((r, i) => (
              <SelectionHighlightLayer key={i} style={{ left: r.left, top: r.top, width: r.width, height: r.height }} />
            ))}
            {selectionMenu && (
              <SelectionMenu style={{ left: selectionMenu.x, top: selectionMenu.y }}>
                <SelectionMenuBtn
                  onMouseDown={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    runSelectionAction('copy')
                  }}>
                  {t('common.copy', '复制')}
                </SelectionMenuBtn>
                <SelectionMenuBtn
                  onMouseDown={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    runSelectionAction('explain')
                  }}>
                  {t('idea.detailPanelAiExplain', 'AI 解释')}
                </SelectionMenuBtn>
                <SelectionMenuBtn
                  onMouseDown={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    runSelectionAction('note')
                  }}>
                  {t('idea.detailPanelOrganizeNote', '整理成笔记')}
                </SelectionMenuBtn>
              </SelectionMenu>
            )}
          </>,
          document.body
        )}
        {selectedBlockPath && selectedBlockPath.length > 0 && (
          <Section>
            <SectionTitle>{t('idea.detailPanelBlockPath')}</SectionTitle>
            <BlockPath>{selectedBlockPath.map((block) => block.title).join(' / ')}</BlockPath>
          </Section>
        )}
        <Section>
          <SectionTitle>
            {selectedBlock ? t('idea.detailPanelBlockTitle') : t('idea.detailPanelTitleLabel', '标题')}
          </SectionTitle>
          <MarkdownBlock dangerouslySetInnerHTML={{ __html: labelHtml }} />
        </Section>

        {normalizedDescription && (
          <Section>
            <SectionTitle>{t('common.description', '描述')}</SectionTitle>
            <MarkdownBlock onClick={handleMarkdownClick} dangerouslySetInnerHTML={{ __html: descHtml }} />
          </Section>
        )}

        {previewSrc &&
          createPortal(
            <ImagePreviewOverlay ref={previewOverlayRef} onClick={() => setPreviewSrc(null)}>
              <ImagePreviewClose
                onClick={(e) => {
                  e.stopPropagation()
                  setPreviewSrc(null)
                }}
                aria-label={t('common.close', '关闭')}>
                <X size={20} />
              </ImagePreviewClose>
              <ImagePreviewHint>滚轮缩放 · 拖动平移 · 双击复位 · Esc/点击空白关闭</ImagePreviewHint>
              <img
                src={previewSrc}
                alt=""
                draggable={false}
                style={{
                  transform: `translate(${previewOffset.x}px, ${previewOffset.y}px) scale(${previewScale})`,
                  cursor: previewScale > 1 ? 'grab' : 'default'
                }}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={handlePreviewPointerDown}
                onPointerMove={handlePreviewPointerMove}
                onPointerUp={handlePreviewPointerUp}
                onPointerCancel={handlePreviewPointerUp}
                onDragStart={(e) => e.preventDefault()}
                onDoubleClick={(e) => {
                  e.stopPropagation()
                  setPreviewScale(1)
                  setPreviewOffset({ x: 0, y: 0 })
                }}
              />
            </ImagePreviewOverlay>,
            document.body
          )}

        {relatedPapers.length > 0 && (
          <Section>
            <SectionTitle>
              <ArrowSquareOut size={12} />
              {t('idea.detailPanelRelatedPapers', {
                count: relatedPapers.length,
                defaultValue: '相关论文 ({{count}})'
              })}
            </SectionTitle>
            <PapersList>
              {relatedPapers.map((paper, i) => {
                const sourceUrl = paper.sourceUrl || paper.pdfUrl || doiToUrl(paper.doi)
                const paperKey = getPaperKey(paper) || `${paper.title}-${i}`
                const isAdded = addedPaperKeys.has(paperKey) || !!isPaperReferenceAdded?.(paper)
                const isAdding = addingPaperKeys.has(paperKey)
                return (
                  <PaperCard key={`${paperKey}-${i}`}>
                    <PaperHeader>
                      <PaperTitle>
                        {sourceUrl ? (
                          <a href={sourceUrl} target="_blank" rel="noreferrer">
                            <ArrowSquareOut size={12} />
                            <span>{paper.title}</span>
                          </a>
                        ) : (
                          <span>{paper.title}</span>
                        )}
                      </PaperTitle>
                      <Button
                        size="small"
                        type={isAdded ? 'default' : 'primary'}
                        icon={isAdded ? <CheckCircle size={12} /> : <PlusCircle size={12} />}
                        loading={isAdding}
                        disabled={!onAddPaperReference || isAdded || isAdding}
                        onClick={() => handleAddPaperReference(paper)}>
                        {isAdded ? t('idea.detailPanelPaperAdded') : t('idea.detailPanelAddPaper')}
                      </Button>
                    </PaperHeader>
                    <PaperMeta>
                      {[paper.authors?.slice(0, 3).join(', '), paper.year, paper.venue, paper.source]
                        .filter(Boolean)
                        .join(' · ')}
                      {paper.citationCount !== undefined
                        ? ` · ${t('idea.detailPanelCitations', { count: paper.citationCount })}`
                        : ''}
                    </PaperMeta>
                    {paper.abstract && <PaperAbstract>{paper.abstract}</PaperAbstract>}
                    {sourceUrl ? (
                      <PaperSource href={sourceUrl} target="_blank" rel="noreferrer">
                        {sourceUrl}
                      </PaperSource>
                    ) : (
                      <PaperMissingSource>{t('idea.detailPanelPaperMissingSource')}</PaperMissingSource>
                    )}
                  </PaperCard>
                )
              })}
            </PapersList>
          </Section>
        )}

        <Section>
          <SectionTitleRow>
            <SectionTitle>{t('idea.detailPanelAnnotation', '批注')}</SectionTitle>
            {!editingAnnotation ? (
              <Button size="small" type="text" onClick={() => setEditingAnnotation(true)}>
                {normalizedAnnotation ? t('common.edit', '编辑') : t('idea.detailPanelAddAnnotation', '添加批注')}
              </Button>
            ) : (
              <Button size="small" type="primary" icon={<FloppyDisk size={12} />} onClick={handleSaveAnnotation}>
                {t('common.save', '保存')}
              </Button>
            )}
          </SectionTitleRow>
          {editingAnnotation ? (
            <Input.TextArea
              value={annotationText}
              onChange={(e) => setAnnotationText(e.target.value)}
              rows={4}
              placeholder={t('idea.detailPanelAnnotationPlaceholder', '输入批注内容，AI修改模式会根据批注进行修改...')}
              autoFocus
            />
          ) : normalizedAnnotation ? (
            <AnnotationBlock dangerouslySetInnerHTML={{ __html: annotationHtml }} />
          ) : (
            <EmptyAnnotation>{t('idea.detailPanelAnnotationEmpty', '暂无批注，点击“添加批注”开始')}</EmptyAnnotation>
          )}
        </Section>
      </ScrollContent>
    </Container>
  )
}

const Container = styled.div`
  display: flex; flex-direction: column; height: 100%; min-height: 0; overflow: hidden;
`

const Header = styled.div`
  display: flex; align-items: center; justify-content: space-between; padding: 10px 12px;
  border-bottom: 0.5px solid var(--color-border);
`

const HeaderTitle = styled.div`
  display: flex; align-items: center; gap: 8px; font-weight: 500;
`

const HeaderActions = styled.div`
  display: flex; align-items: center; gap: 4px;
`

const ActionBtn = styled.button`
  display: flex; align-items: center; justify-content: center; width: 24px; height: 24px; border: none;
  border-radius: 4px; background: transparent; color: var(--color-text-3); cursor: pointer;
  &:hover { background: var(--color-background-soft); color: var(--color-text); }
`

const ScrollContent = styled.div`
  position: relative; flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column;
  gap: 16px; user-select: text; -webkit-user-select: text; cursor: auto;

  ::selection { background: rgba(16, 185, 129, 0.28); }
  *::selection { background: rgba(16, 185, 129, 0.28); }
`

const ImagePreviewOverlay = styled.div`
  position: fixed; inset: 0; z-index: 2000; display: flex; align-items: center; justify-content: center;
  padding: 32px; overflow: hidden; background: rgba(0, 0, 0, 0.72); backdrop-filter: blur(2px);
  cursor: zoom-out;
  img {
    max-width: 92vw; max-height: 90vh; object-fit: contain; border-radius: 8px;
    box-shadow: 0 16px 48px -12px rgba(0, 0, 0, 0.6); background: #fff; will-change: transform;
    user-select: none; -webkit-user-drag: none;
  }
`

const ImagePreviewHint = styled.div`
  position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); z-index: 2001; padding: 6px 14px;
  border-radius: 14px; font-size: 12px; color: #fff; background: rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(4px); pointer-events: none; white-space: nowrap;
`

const ImagePreviewClose = styled.button`
  position: fixed; top: 20px; right: 24px; z-index: 2001; width: 36px; height: 36px; display: flex;
  align-items: center; justify-content: center; border: none; border-radius: 50%; color: #fff;
  background: rgba(255, 255, 255, 0.16); cursor: pointer; transition: background 0.15s ease;
  &:hover { background: rgba(255, 255, 255, 0.3); }
`

const SelectionHighlightLayer = styled.div`
  position: fixed; z-index: 1290; pointer-events: none; background: rgba(16, 185, 129, 0.32);
  border-radius: 2px; mix-blend-mode: multiply;
  body[theme-mode='dark'] & { background: rgba(16, 185, 129, 0.45); mix-blend-mode: screen; }
`

const SelectionMenu = styled.div`
  position: fixed; z-index: 1300; transform: translate(-50%, calc(-100% - 8px)); display: flex;
  align-items: center; gap: 2px; padding: 3px; border-radius: 8px; background: var(--color-background, #fff);
  border: 1px solid var(--color-border); box-shadow: 0 8px 24px -8px rgba(0, 0, 0, 0.28); white-space: nowrap;
`

const SelectionMenuBtn = styled.button`
  border: none; background: transparent; color: var(--color-text-2); font-size: 12.5px; padding: 5px 10px;
  border-radius: 6px; cursor: pointer;
  & + & { border-left: 1px solid var(--color-border); border-radius: 0; }
  &:first-child { border-radius: 6px 0 0 6px; }
  &:last-child { border-radius: 0 6px 6px 0; }
  &:hover { background: var(--color-primary); color: #fff; }
`

const Section = styled.div`
  display: flex; flex-direction: column; gap: 6px;
`

const SectionTitle = styled.div`
  font-size: 12px; font-weight: 500; color: var(--color-text-2); display: flex; align-items: center; gap: 4px;
`

const SectionTitleRow = styled.div`
  display: flex; align-items: center; justify-content: space-between;
`

const BlockPath = styled.div`
  padding: 7px 9px; border: 1px solid var(--color-border); border-radius: 8px;
  background: var(--color-background-soft); color: var(--color-text-2); font-size: 12px; line-height: 1.5;
`

const MarkdownBlock = styled.div`
  font-size: 13px; line-height: 1.6;
  p { margin: 0 0 8px; }
  img {
    max-width: 100%; border-radius: 8px; cursor: zoom-in; transition: filter 0.15s ease;
    /* 容器开了 user-select:text 后，点击图片会被当成“选中图片”从而吞掉 click 事件；这里禁用图片的选中/拖拽以恢复点击放大 */
    user-select: none; -webkit-user-select: none; -webkit-user-drag: none;
  }
  img:hover { filter: brightness(0.97); }
  table { border-collapse: collapse; width: 100%; margin: 8px 0; }
  th, td { border: 1px solid var(--color-border); padding: 4px 8px; font-size: 12px; }
  th { background: var(--color-background-soft); }
  code { background: var(--color-background-soft); padding: 1px 4px; border-radius: 3px; font-size: 12px; }
  pre { background: var(--color-background-soft); padding: 8px; border-radius: 6px; overflow-x: auto; }
  .katex-display { margin: 8px 0; overflow-x: auto; overflow-y: hidden; }
  .katex { font-size: 1em; white-space: normal; }
`

const PapersList = styled.div`
  display: flex; flex-direction: column; gap: 8px;
`

const PaperCard = styled.div`
  padding: 9px 10px; background: var(--color-background-soft); border: 1px solid var(--color-border);
  border-radius: 6px; display: flex; flex-direction: column; gap: 6px;
`

const PaperHeader = styled.div`
  display: flex; align-items: flex-start; justify-content: space-between; gap: 8px;
`

const PaperTitle = styled.div`
  min-width: 0; font-size: 12px; font-weight: 600; line-height: 1.45; color: var(--color-text);
  a {
    display: inline-flex; align-items: flex-start; gap: 4px; color: #2563eb; text-decoration: none;
    word-break: break-word;
  }
  a:hover { text-decoration: underline; }
  svg { flex-shrink: 0; margin-top: 2px; }
`

const PaperMeta = styled.div`
  font-size: 11px; color: var(--color-text-3); line-height: 1.4;
`

const PaperAbstract = styled.div`
  font-size: 11px; color: var(--color-text-2); line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 3;
  -webkit-box-orient: vertical; overflow: hidden;
`

const PaperSource = styled.a`
  font-size: 11px; color: #2563eb; text-decoration: none; word-break: break-all;
  &:hover { text-decoration: underline; }
`

const PaperMissingSource = styled.div`
  font-size: 11px; color: #b45309; line-height: 1.4;
`

const AnnotationBlock = styled(MarkdownBlock)`
  padding: 8px; background: rgba(245, 158, 11, 0.08); border-left: 3px solid #f59e0b; border-radius: 4px;
`

const EmptyAnnotation = styled.div`
  font-size: 12px; color: var(--color-text-3); padding: 12px; text-align: center;
`

const EmptyState = styled.div`
  display: flex; align-items: center; justify-content: center; height: 100%; color: var(--color-text-3);
  font-size: 13px;
`

export default NodeDetailPanel
