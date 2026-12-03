/**
 * LaTeX element renderer
 * Renders formula via KaTeX (with SVG path fallback)
 */
import 'katex/dist/katex.min.css'

import katex from 'katex'
import React, { useMemo } from 'react'

import type { SlideLatexElement } from '../types'

interface LatexElementProps {
  element: SlideLatexElement
  scale?: number
}

const LatexElement: React.FC<LatexElementProps> = ({ element }) => {
  const { latex, path, color, strokeWidth, viewBox } = element

  // Prefer KaTeX rendering if latex string is available
  const katexHtml = useMemo(() => {
    if (!latex) return null
    try {
      return katex.renderToString(latex, {
        throwOnError: false,
        displayMode: true,
        output: 'html'
      })
    } catch {
      return null
    }
  }, [latex])

  if (katexHtml) {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          color: color || '#000'
        }}>
        <div dangerouslySetInnerHTML={{ __html: katexHtml }} style={{ fontSize: '1.4em' }} />
      </div>
    )
  }

  // Fallback: SVG path rendering
  if (path && viewBox) {
    const [vw, vh] = viewBox
    return (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <svg viewBox={`0 0 ${vw} ${vh}`} style={{ width: '100%', height: '100%' }} preserveAspectRatio="xMidYMid meet">
          <path d={path} fill={color || '#000'} stroke={color || '#000'} strokeWidth={strokeWidth || 0} />
        </svg>
      </div>
    )
  }

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: '#9ca3af',
        fontSize: 14
      }}>
      空公式
    </div>
  )
}

export default LatexElement
