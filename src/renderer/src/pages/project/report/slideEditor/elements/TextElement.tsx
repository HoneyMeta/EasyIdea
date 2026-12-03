/**
 * Text element renderer
 * Renders HTML content with positioning, rotation, shadow, outline, opacity
 * Supports inline editing via contentEditable when editing=true
 */
import 'katex/dist/katex.min.css'

import React, { useCallback, useEffect, useMemo, useRef } from 'react'

import { useHistoryStore } from '../historyStore'
import { useSlideDataStore } from '../slideDataStore'
import type { SlideTextElement } from '../types'

interface TextElementProps {
  element: SlideTextElement
  scale?: number
  editing?: boolean
}

const TextElement: React.FC<TextElementProps> = ({ element, editing = false }) => {
  const {
    content,
    defaultFontName,
    defaultColor,
    fill,
    outline,
    shadow,
    opacity,
    lineHeight,
    wordSpace,
    paragraphSpace,
    vertical
  } = element

  const editorRef = useRef<HTMLDivElement>(null)
  const updateElement = useSlideDataStore((s) => s.updateElement)

  const shadowStyle = useMemo(() => {
    if (!shadow) return undefined
    return `${shadow.h}px ${shadow.v}px ${shadow.blur}px ${shadow.color}`
  }, [shadow])

  const outlineStyle = useMemo(() => {
    if (!outline?.width) return undefined
    return `${outline.width}px ${outline.style || 'solid'} ${outline.color || '#000'}`
  }, [outline])

  const containerStyle: React.CSSProperties = {
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    backgroundColor: fill || undefined,
    border: outlineStyle,
    opacity: opacity ?? 1,
    boxShadow: shadowStyle,
    fontFamily: defaultFontName || undefined,
    color: defaultColor || '#333',
    lineHeight: lineHeight ? `${lineHeight}em` : '1.5em',
    letterSpacing: wordSpace ? `${wordSpace}px` : undefined,
    writingMode: vertical ? 'vertical-rl' : undefined,
    overflow: 'visible',
    wordBreak: 'break-word',
    padding: '0.08em 0 0.18em'
  }

  const innerStyle: React.CSSProperties = useMemo(() => {
    const style: React.CSSProperties = {}
    if (paragraphSpace !== undefined) {
      style.paddingTop = 0
    }
    return style
  }, [paragraphSpace])

  const paragraphCss = useMemo(() => {
    const blockMarginBottom = paragraphSpace ?? 0
    return `
      .slide-text-content,
      .slide-text-content * { box-sizing: border-box; }
      .slide-text-content > :first-child { margin-top: 0 !important; }
      .slide-text-content > :last-child { margin-bottom: 0 !important; }
      .slide-text-content p { margin-bottom: ${blockMarginBottom}px; }
      .slide-text-content p:last-child { margin-bottom: 0; }
      .slide-text-content p,
      .slide-text-content h1,
      .slide-text-content h2,
      .slide-text-content h3,
      .slide-text-content h4,
      .slide-text-content h5,
      .slide-text-content h6,
      .slide-text-content ul,
      .slide-text-content ol,
      .slide-text-content blockquote,
      .slide-text-content pre {
        margin-top: 0;
        margin-bottom: ${blockMarginBottom}px;
      }
      .slide-text-content ul,
      .slide-text-content ol { padding-left: 1.25em; }
      .slide-text-content .easyidea-formula {
        display: inline-block;
        white-space: nowrap;
        vertical-align: -0.12em;
      }
      .slide-text-content .katex { font-size: 1em; }
    `
  }, [paragraphSpace])

  // Set content and focus when entering edit mode (ref-based to avoid React re-render issues)
  useEffect(() => {
    if (editing && editorRef.current) {
      editorRef.current.innerHTML = content
      // Focus and place cursor at end
      editorRef.current.focus()
      const sel = window.getSelection()
      if (sel && editorRef.current.childNodes.length > 0) {
        sel.selectAllChildren(editorRef.current)
        sel.collapseToEnd()
      }
    }
  }, [editing]) // intentionally only depend on editing, not content

  // Save content on blur
  const handleBlur = useCallback(() => {
    if (!editorRef.current) return
    const newContent = editorRef.current.innerHTML
    if (newContent !== content) {
      useHistoryStore.getState().pushSnapshot()
      updateElement({ id: element.id, props: { content: newContent } as any })
    }
  }, [content, element.id, updateElement])

  if (editing) {
    return (
      <div style={containerStyle}>
        {paragraphCss && <style>{paragraphCss}</style>}
        <div
          ref={editorRef}
          className="slide-text-content"
          style={{ ...innerStyle, outline: 'none', minHeight: '1em', width: '100%', cursor: 'text' }}
          contentEditable
          suppressContentEditableWarning
          onBlur={handleBlur}
          onMouseDown={(e) => e.stopPropagation()}
        />
      </div>
    )
  }

  return (
    <div style={containerStyle}>
      {paragraphCss && <style>{paragraphCss}</style>}
      <div
        className="slide-text-content"
        style={{ ...innerStyle, width: '100%' }}
        dangerouslySetInnerHTML={{ __html: content }}
      />
    </div>
  )
}

export default TextElement
