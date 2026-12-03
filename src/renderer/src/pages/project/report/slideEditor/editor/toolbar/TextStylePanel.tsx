/**
 * Text style panel with font dropdown
 */
import React, { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { FONTS } from '../../configs/font'
import { useHistoryStore } from '../../historyStore'
import { useSlideDataStore } from '../../slideDataStore'
import type { SlideTextElement } from '../../types'
import {
  panelColorInputStyle,
  panelInputStyle,
  panelLabelStyle,
  panelRowStyle,
  panelSelectStyle,
  panelTitleStyle
} from './panelTheme'

interface Props {
  element: SlideTextElement
}

const FONT_SIZES = [12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 96]

/** Extract the most common font-size from HTML content */
function extractFontSize(html: string): number {
  const matches = html.match(/font-size:\s*(\d+)px/g)
  if (!matches || matches.length === 0) return 16
  // Return the first found font size
  const m = matches[0].match(/(\d+)/)
  return m ? parseInt(m[1]) : 16
}

/** Replace all font-size values in HTML content */
function replaceFontSize(html: string, newSize: number): string {
  if (/font-size:\s*\d+px/.test(html)) {
    return html.replace(/font-size:\s*\d+px/g, `font-size: ${newSize}px`)
  }
  // If no font-size found, wrap content in a span with font-size
  // But if content has <p> tags, add font-size to each <p> style
  if (html.includes('<p')) {
    return html
      .replace(/<p([^>]*)style="([^"]*)"([^>]*)>/g, (_match, pre, style, post) => {
        const newStyle = style.replace(/font-size:\s*\d+px;?\s*/g, '') + `font-size: ${newSize}px;`
        return `<p${pre}style="${newStyle}"${post}>`
      })
      .replace(/<p(?![^>]*style=)([^>]*)>/g, `<p style="font-size: ${newSize}px;"$1>`)
  }
  return html
}

/** Replace all color values in HTML content inline styles */
function replaceColor(html: string, newColor: string): string {
  // Replace color in style attributes (but not background-color)
  if (/(?<![a-z-])color:\s*#[0-9a-fA-F]{3,8}/.test(html)) {
    return html.replace(/(?<![a-z-])color:\s*#[0-9a-fA-F]{3,8}/g, `color: ${newColor}`)
  }
  if (/(?<![a-z-])color:\s*rgb/.test(html)) {
    return html.replace(/(?<![a-z-])color:\s*rgb\([^)]*\)/g, `color: ${newColor}`)
  }
  return html
}

const TextStylePanel: React.FC<Props> = ({ element }) => {
  const { t } = useTranslation()
  const updateElement = useSlideDataStore((s) => s.updateElement)

  const update = (props: Partial<SlideTextElement>) => {
    useHistoryStore.getState().pushSnapshot()
    updateElement({ id: element.id, props: props as any })
  }

  const currentFontSize = useMemo(() => extractFontSize(element.content || ''), [element.content])

  const handleFontSizeChange = useCallback(
    (newSize: number) => {
      const newContent = replaceFontSize(element.content || '', newSize)
      useHistoryStore.getState().pushSnapshot()
      updateElement({ id: element.id, props: { content: newContent } as any })
    },
    [element.content, element.id, updateElement]
  )

  const handleColorChange = useCallback(
    (newColor: string) => {
      const newContent = replaceColor(element.content || '', newColor)
      useHistoryStore.getState().pushSnapshot()
      updateElement({ id: element.id, props: { defaultColor: newColor, content: newContent } as any })
    },
    [element.content, element.id, updateElement]
  )

  return (
    <div>
      <div style={panelTitleStyle}>{t('report.text.title')}</div>
      <div style={panelRowStyle}>
        <div style={panelLabelStyle}>{t('report.text.font')}</div>
        <select
          style={panelSelectStyle}
          value={element.defaultFontName || ''}
          onChange={(e) => update({ defaultFontName: e.target.value })}>
          {FONTS.map((f) => (
            <option key={f.value} value={f.value} style={{ fontFamily: f.value || undefined }}>
              {f.label}
            </option>
          ))}
        </select>
      </div>
      <div style={{ display: 'flex', gap: 8, ...panelRowStyle }}>
        <div style={{ flex: 1 }}>
          <div style={panelLabelStyle}>{t('report.text.font_size')}</div>
          <select
            style={panelSelectStyle}
            value={currentFontSize}
            onChange={(e) => handleFontSizeChange(Number(e.target.value))}>
            {FONT_SIZES.map((v) => (
              <option key={v} value={v}>
                {v}px
              </option>
            ))}
          </select>
        </div>
        <div style={{ flex: 1 }}>
          <div style={panelLabelStyle}>{t('report.text.line_height')}</div>
          <select
            style={panelSelectStyle}
            value={element.lineHeight ?? 1.5}
            onChange={(e) => update({ lineHeight: Number(e.target.value) })}>
            {[1, 1.2, 1.5, 1.8, 2, 2.5, 3].map((v) => (
              <option key={v} value={v}>
                {t('report.text.line_multiple', { num: v })}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, ...panelRowStyle }}>
        <div style={{ flex: 1 }}>
          <div style={panelLabelStyle}>{t('report.common.color')}</div>
          <input
            type="color"
            value={element.defaultColor || '#333333'}
            onChange={(e) => handleColorChange(e.target.value)}
            style={panelColorInputStyle}
          />
        </div>
        <div style={{ flex: 1 }}>
          <div style={panelLabelStyle}>{t('report.text.fill')}</div>
          <input
            type="color"
            value={element.fill || '#ffffff'}
            onChange={(e) => update({ fill: e.target.value })}
            style={panelColorInputStyle}
          />
        </div>
      </div>
      <div style={panelRowStyle}>
        <div style={panelLabelStyle}>{t('report.common.opacity')}</div>
        <input
          style={{ ...panelInputStyle, width: 80 }}
          type="number"
          step="0.1"
          min="0"
          max="1"
          value={element.opacity ?? 1}
          onChange={(e) => update({ opacity: Number(e.target.value) })}
        />
      </div>
    </div>
  )
}

export default TextStylePanel
