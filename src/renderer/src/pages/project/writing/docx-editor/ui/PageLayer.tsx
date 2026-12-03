import { DOMSerializer } from '@tiptap/pm/model'
import type { FC } from 'react'
import { memo, useEffect, useMemo, useState } from 'react'

import type { DocxEditorController } from '../controller'
import { modelToDoc } from '../convert'
import type { EditorBlock } from '../engine/types'
import type { PageBox, PaginationResult } from '../pagination'
import { FootnoteArea, GapBand, PageHeaderFooter, PageSheet } from './styles'

interface PageLayerProps {
  controller: DocxEditorController
  pagination: PaginationResult
  /** Visible stage range (unscaled px) for virtualisation. */
  visibleTop: number
  visibleBottom: number
  modelVersion: number
  onEditStory(page: PageBox, kind: 'header' | 'footer'): void
  onEditNote(noteId: string): void
}

const htmlCache = new WeakMap<object, Map<string, string>>()

function storyHtml(controller: DocxEditorController, key: string, blocks: EditorBlock[]): string {
  let cache = htmlCache.get(controller.model)
  if (!cache) {
    cache = new Map()
    htmlCache.set(controller.model, cache)
  }
  const cached = cache.get(key)
  if (cached !== undefined) return cached
  if (typeof document === 'undefined') return ''
  const doc = modelToDoc(controller.schema, blocks)
  const fragment = DOMSerializer.fromSchema(controller.schema).serializeFragment(doc.content)
  const div = document.createElement('div')
  div.appendChild(fragment)
  const html = div.innerHTML
  cache.set(key, html)
  return html
}

function withPageFields(html: string, page: PageBox, pageCount: number): string {
  return html
    .replace(/(<span[^>]*data-field="PAGE"[^>]*>)[^<]*(<\/span>)/g, `$1${page.pageNumberText}$2`)
    .replace(/(<span[^>]*data-field="NUMPAGES"[^>]*>)[^<]*(<\/span>)/g, `$1${pageCount}$2`)
    .replace(/(<span[^>]*data-field="SECTIONPAGES"[^>]*>)[^<]*(<\/span>)/g, `$1${pageCount}$2`)
}

function noteText(controller: DocxEditorController, noteId: string): string {
  const note = controller.model.notes[`footnote:${noteId}`]
  if (!note) return ''
  return note.blocks
    .map((block) =>
      block.type === 'paragraph'
        ? block.items.map((item) => (item.type === 'text' ? item.text : (item.data?.text ?? ''))).join('')
        : ''
    )
    .join('\n')
}

const PageLayer: FC<PageLayerProps> = ({
  controller,
  pagination,
  visibleTop,
  visibleBottom,
  modelVersion,
  onEditStory,
  onEditNote
}) => {
  const pages = pagination.pages
  const margin = 1200
  const visible = pages.filter(
    (page) => page.top + page.height >= visibleTop - margin && page.top <= visibleBottom + margin
  )
  const footnoteNumbers = useMemo(() => {
    const numbers = new Map<string, number>()
    controller.state.doc.descendants((node) => {
      if (node.type.name === 'docx_atom' && node.attrs.kind === 'footnoteRef' && node.attrs.data?.noteId) {
        // custom-mark notes take no number (0 = no label)
        if (node.attrs.data.customMark) numbers.set(node.attrs.data.noteId, 0)
        else if (!numbers.has(node.attrs.data.noteId))
          numbers.set(node.attrs.data.noteId, [...numbers.values()].filter(Boolean).length + 1)
      }
      return true
    })
    return numbers
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller, pagination])

  return (
    <>
      {visible.map((page) => {
        const left = pagination.contentLeft - page.marginLeft
        const headerBlocks = page.headerStory ? controller.model.stories[page.headerStory]?.blocks : undefined
        const footerBlocks = page.footerStory ? controller.model.stories[page.footerStory]?.blocks : undefined
        const textWidth = page.width - page.marginLeft - page.marginRight
        return (
          <PageSheet
            key={page.index}
            data-page-index={page.index}
            style={{ top: page.top, left, width: page.width, height: page.height }}>
            <PageHeaderFooter
              $editable
              style={{
                left: page.marginLeft,
                width: textWidth,
                top: page.headerDistance,
                height: Math.max(16, page.marginTop - page.headerDistance)
              }}
              onDoubleClick={() => onEditStory(page, 'header')}
              dangerouslySetInnerHTML={{
                __html: headerBlocks
                  ? withPageFields(
                      storyHtml(controller, `${page.headerStory}:${modelVersion}`, headerBlocks),
                      page,
                      pages.length
                    )
                  : ''
              }}
            />
            {page.columnRules?.map((rule) => (
              <div
                key={`${rule.x}:${rule.top}`}
                className="docx-column-rule"
                style={{
                  position: 'absolute',
                  left: rule.x,
                  top: rule.top,
                  height: Math.max(0, rule.bottom - rule.top),
                  borderLeft: '1px solid #000'
                }}
              />
            ))}
            {page.footnotes.length > 0 && (
              <FootnoteArea
                style={{ left: page.marginLeft, width: textWidth, bottom: page.marginBottom }}
                onDoubleClick={() => onEditNote(page.footnotes[0])}>
                {page.footnotes.map((noteId) => (
                  <div key={noteId} className="docx-footnote-line" onDoubleClick={() => onEditNote(noteId)}>
                    <sup>{footnoteNumbers.get(noteId) === 0 ? '' : (footnoteNumbers.get(noteId) ?? '*')}</sup>
                    {noteText(controller, noteId)}
                  </div>
                ))}
              </FootnoteArea>
            )}
            <PageHeaderFooter
              $editable
              style={{
                left: page.marginLeft,
                width: textWidth,
                bottom: page.footerDistance,
                height: Math.max(16, page.marginBottom - page.footerDistance)
              }}
              onDoubleClick={() => onEditStory(page, 'footer')}
              dangerouslySetInnerHTML={{
                __html: footerBlocks
                  ? withPageFields(
                      storyHtml(controller, `${page.footerStory}:${modelVersion}`, footerBlocks),
                      page,
                      pages.length
                    )
                  : ''
              }}
            />
          </PageSheet>
        )
      })}
    </>
  )
}

/** Bands that cover the gaps between pages above the content (hides table borders crossing them). */
export const GapLayer: FC<{ pagination: PaginationResult; visibleTop: number; visibleBottom: number }> = memo(
  ({ pagination, visibleTop, visibleBottom }) => {
    const bands: Array<{ top: number; height: number }> = []
    const pages = pagination.pages
    for (let index = 0; index < pages.length - 1; index++) {
      const top = pages[index].top + pages[index].height
      const height = pages[index + 1].top - top
      if (top + height < visibleTop - 1200 || top > visibleBottom + 1200) continue
      bands.push({ top, height })
    }
    return (
      <>
        {bands.map((band) => (
          <GapBand key={band.top} style={{ top: band.top, height: band.height }} />
        ))}
      </>
    )
  }
)

const MemoPageLayer = memo(PageLayer)

/**
 * Page boxes + gap bands, virtualised by the scroll position. Owns its scroll state so scrolling
 * re-renders only this layer (not the ribbon, rail or editor host).
 */
export const VirtualPages: FC<{
  controller: DocxEditorController
  pagination: PaginationResult
  scroller: HTMLElement | null
  scale: number
  viewportHeight: number
  modelVersion: number
  onEditStory(page: PageBox, kind: 'header' | 'footer'): void
  onEditNote(noteId: string): void
}> = memo(({ controller, pagination, scroller, scale, viewportHeight, modelVersion, onEditStory, onEditNote }) => {
  const [scrollTop, setScrollTop] = useState(() => scroller?.scrollTop ?? 0)
  useEffect(() => {
    if (!scroller) return
    let frame = 0
    const onScroll = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        const top = scroller.scrollTop
        // only when the window moved by a few hundred px: pages are rendered with a margin
        setScrollTop((current) => (Math.abs(current - top) > 300 ? top : current))
      })
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [scroller])
  const visibleTop = Math.max(0, (scrollTop - 20) / scale)
  const visibleBottom = visibleTop + viewportHeight / scale
  return (
    <>
      <MemoPageLayer
        controller={controller}
        pagination={pagination}
        visibleTop={visibleTop}
        visibleBottom={visibleBottom}
        modelVersion={modelVersion}
        onEditStory={onEditStory}
        onEditNote={onEditNote}
      />
      <GapLayer pagination={pagination} visibleTop={visibleTop} visibleBottom={visibleBottom} />
    </>
  )
})

export default MemoPageLayer
