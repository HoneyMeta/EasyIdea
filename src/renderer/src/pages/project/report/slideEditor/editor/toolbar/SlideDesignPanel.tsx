/**
 * Slide design panel (background, theme, presets)
 */
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useHistoryStore } from '../../historyStore'
import { useSlideDataStore } from '../../slideDataStore'
import type { SlideBackground } from '../../types'
import {
  panelColorInputStyle,
  panelCompactInputStyle,
  panelDividerStyle,
  panelLabelStyle,
  panelPrimaryButtonStyle,
  panelRowStyle,
  panelSelectStyle,
  panelSmallButtonStyle
} from './panelTheme'

const smallBtnStyle: React.CSSProperties = {
  ...panelSmallButtonStyle,
  padding: '4px 10px'
}

const BG_PRESETS: { nameKey: string; bg: SlideBackground }[] = [
  { nameKey: 'report.design.bg_white', bg: { type: 'solid', color: '#ffffff' } },
  { nameKey: 'report.design.bg_light_gray', bg: { type: 'solid', color: '#f8f9fa' } },
  { nameKey: 'report.design.bg_dark_blue', bg: { type: 'solid', color: '#1e3a5f' } },
  { nameKey: 'report.design.bg_dark_gray', bg: { type: 'solid', color: '#2d3436' } },
  {
    nameKey: 'report.design.bg_blue_gradient',
    bg: {
      type: 'gradient',
      gradient: {
        type: 'linear',
        rotate: 135,
        colors: [
          { pos: 0, color: '#667eea' },
          { pos: 100, color: '#764ba2' }
        ]
      }
    }
  },
  {
    nameKey: 'report.design.bg_green_gradient',
    bg: {
      type: 'gradient',
      gradient: {
        type: 'linear',
        rotate: 135,
        colors: [
          { pos: 0, color: '#11998e' },
          { pos: 100, color: '#38ef7d' }
        ]
      }
    }
  },
  {
    nameKey: 'report.design.bg_orange_gradient',
    bg: {
      type: 'gradient',
      gradient: {
        type: 'linear',
        rotate: 135,
        colors: [
          { pos: 0, color: '#f093fb' },
          { pos: 100, color: '#f5576c' }
        ]
      }
    }
  },
  {
    nameKey: 'report.design.bg_dark_gradient',
    bg: {
      type: 'gradient',
      gradient: {
        type: 'linear',
        rotate: 135,
        colors: [
          { pos: 0, color: '#0c3547' },
          { pos: 100, color: '#204f64' }
        ]
      }
    }
  }
]

const SlideDesignPanel: React.FC = () => {
  const { t } = useTranslation()
  const theme = useSlideDataStore((s) => s.theme)
  const setTheme = useSlideDataStore((s) => s.setTheme)
  const updateSlide = useSlideDataStore((s) => s.updateSlide)
  const slides = useSlideDataStore((s) => s.slides)
  const currentSlide = useSlideDataStore((s) => s.getCurrentSlide())
  const [bgType, setBgType] = useState<'solid' | 'gradient' | 'image'>(currentSlide?.background?.type || 'solid')
  const [gradColor1, setGradColor1] = useState('#667eea')
  const [gradColor2, setGradColor2] = useState('#764ba2')
  const [gradRotate, setGradRotate] = useState(135)

  const bgColor = currentSlide?.background?.color || theme.backgroundColor || '#ffffff'

  const applyBg = (bg: SlideBackground) => {
    useHistoryStore.getState().pushSnapshot()
    updateSlide({ background: bg })
  }

  const handleBgColorChange = (color: string) => {
    applyBg({ type: 'solid', color })
  }

  const handleGradientApply = () => {
    applyBg({
      type: 'gradient',
      gradient: {
        type: 'linear',
        rotate: gradRotate,
        colors: [
          { pos: 0, color: gradColor1 },
          { pos: 100, color: gradColor2 }
        ]
      }
    })
  }

  const handleImageUpload = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0]
      if (!file) return
      const reader = new FileReader()
      reader.onload = (ev) => {
        applyBg({ type: 'image', image: { src: ev.target?.result as string, size: 'cover' } })
      }
      reader.readAsDataURL(file)
    }
    input.click()
  }

  const applyToAll = () => {
    if (!currentSlide?.background) return
    useHistoryStore.getState().pushSnapshot()
    const bg = currentSlide.background
    const setSlides = useSlideDataStore.getState().setSlides
    setSlides(slides.map((s) => ({ ...s, background: bg })))
  }

  const handleThemeColorChange = (index: number, color: string) => {
    useHistoryStore.getState().pushSnapshot()
    const newColors = [...theme.themeColors]
    newColors[index] = color
    setTheme({ themeColors: newColors })
  }

  return (
    <div>
      {/* Background presets */}
      <div style={{ ...panelRowStyle, marginBottom: 12 }}>
        <div style={panelLabelStyle}>{t('report.design.quick_bg')}</div>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {BG_PRESETS.map((p) => {
            const bg = p.bg
            let preview: React.CSSProperties = {}
            if (bg.type === 'solid') preview = { backgroundColor: bg.color }
            else if (bg.type === 'gradient' && bg.gradient) {
              const stops = bg.gradient.colors.map((c) => `${c.color} ${c.pos}%`).join(', ')
              preview = { background: `linear-gradient(${bg.gradient.rotate}deg, ${stops})` }
            }
            return (
              <button
                key={p.nameKey}
                type="button"
                title={t(p.nameKey)}
                onClick={() => applyBg(bg)}
                style={{
                  width: 28,
                  height: 28,
                  border: '1px solid var(--color-border)',
                  borderRadius: 4,
                  cursor: 'pointer',
                  padding: 0,
                  ...preview
                }}
              />
            )
          })}
        </div>
      </div>

      {/* Background type selector */}
      <div style={{ ...panelRowStyle, marginBottom: 12 }}>
        <div style={panelLabelStyle}>{t('report.design.bg_type')}</div>
        <select style={panelSelectStyle} value={bgType} onChange={(e) => setBgType(e.target.value as any)}>
          <option value="solid">{t('report.design.solid')}</option>
          <option value="gradient">{t('report.design.gradient')}</option>
          <option value="image">{t('report.image.title_short')}</option>
        </select>
      </div>

      {bgType === 'solid' && (
        <div style={{ ...panelRowStyle, marginBottom: 12 }}>
          <div style={panelLabelStyle}>{t('report.design.bg_color')}</div>
          <input
            type="color"
            value={bgColor}
            onChange={(e) => handleBgColorChange(e.target.value)}
            style={panelColorInputStyle}
          />
        </div>
      )}

      {bgType === 'gradient' && (
        <div style={{ ...panelRowStyle, marginBottom: 12 }}>
          <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
            <div>
              <div style={panelLabelStyle}>{t('report.design.color_1')}</div>
              <input
                type="color"
                value={gradColor1}
                onChange={(e) => setGradColor1(e.target.value)}
                style={panelColorInputStyle}
              />
            </div>
            <div>
              <div style={panelLabelStyle}>{t('report.design.color_2')}</div>
              <input
                type="color"
                value={gradColor2}
                onChange={(e) => setGradColor2(e.target.value)}
                style={panelColorInputStyle}
              />
            </div>
            <div>
              <div style={panelLabelStyle}>{t('report.design.angle')}</div>
              <input
                type="number"
                value={gradRotate}
                onChange={(e) => setGradRotate(Number(e.target.value))}
                style={{ ...panelCompactInputStyle, width: 50, padding: '2px 4px', fontSize: 12 }}
              />
            </div>
          </div>
          <button type="button" style={panelPrimaryButtonStyle} onClick={handleGradientApply}>
            {t('report.design.apply_gradient')}
          </button>
        </div>
      )}

      {bgType === 'image' && (
        <div style={{ ...panelRowStyle, marginBottom: 12 }}>
          <button type="button" style={smallBtnStyle} onClick={handleImageUpload}>
            {t('report.design.upload_bg_image')}
          </button>
        </div>
      )}

      {/* Apply to all */}
      <div style={{ ...panelRowStyle, marginBottom: 12 }}>
        <button type="button" style={{ ...smallBtnStyle, width: '100%' }} onClick={applyToAll}>
          {t('report.design.apply_to_all')}
        </button>
      </div>

      <div style={panelDividerStyle} />

      {/* Theme colors */}
      <div>
        <div style={panelLabelStyle}>{t('report.common.theme_color')}</div>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {theme.themeColors.map((color, i) => (
            <input
              key={i}
              type="color"
              value={color}
              onChange={(e) => handleThemeColorChange(i, e.target.value)}
              style={panelColorInputStyle}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

export default SlideDesignPanel
