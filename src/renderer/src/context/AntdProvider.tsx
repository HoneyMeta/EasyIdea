import { useSettings } from '@renderer/hooks/useSettings'
import type { LanguageVarious } from '@renderer/types'
import { App as AntdApp, ConfigProvider, theme, type ThemeConfig } from 'antd'
import enUS from 'antd/locale/en_US'
import zhCN from 'antd/locale/zh_CN'
import { type PropsWithChildren, useMemo } from 'react'

import { useTheme } from './ThemeProvider'

/** antd ships Chinese for everything EasyIdea does not list here. */
const LOCALES: Partial<Record<LanguageVarious, typeof zhCN>> = { 'en-US': enUS }
export const antdLocale = (language: LanguageVarious) => LOCALES[language] ?? zhCN

// Values shared by several components below.
const singleLineControl = { controlHeight: 30, colorBorder: 'var(--color-border)' }
const softBackground = 'var(--color-background-soft)'
const flatButton = Object.fromEntries(
  ['boxShadow', 'boxShadowSecondary', 'defaultShadow', 'dangerShadow', 'primaryShadow'].map((token) => [token, 'none'])
)

/** Component tokens that bring antd in line with the app's own look (flat, compact, CSS variables). */
const COMPONENTS: ThemeConfig['components'] = {
  Button: { ...flatButton, controlHeight: 30, paddingInline: 10 },
  Input: { ...singleLineControl },
  InputNumber: { ...singleLineControl },
  Select: { ...singleLineControl },
  Menu: { activeBarBorderWidth: 0, darkItemBg: 'transparent' },
  Collapse: { headerBg: 'transparent' },
  Tooltip: { fontSize: 13 },
  ColorPicker: { fontFamily: 'var(--code-font-family)' },
  Segmented: { itemActiveBg: softBackground, itemHoverBg: softBackground, trackBg: 'rgba(153,153,153,0.15)' },
  // the small switch is used in dense lists
  Switch: {
    colorTextQuaternary: 'rgba(153,153,153,0.20)',
    trackPadding: 1.5,
    trackMinWidth: 40,
    handleSize: 19,
    trackMinWidthSM: 28,
    trackHeightSM: 17,
    handleSizeSM: 14
  },
  Dropdown: { controlPaddingHorizontal: 8, paddingXS: 4, borderRadiusLG: 10, borderRadiusSM: 8 },
  Popover: { borderRadiusLG: 10 },
  Slider: {
    railSize: 5,
    dotSize: 7,
    handleSize: 15,
    handleSizeHover: 15,
    handleLineWidth: 1.5,
    colorBgElevated: '#ffffff'
  },
  Modal: { colorBgElevated: 'var(--modal-background)' },
  Divider: { colorSplit: 'rgba(128,128,128,0.15)' },
  Splitter: { splitBarSize: 0.5, splitBarDraggableSize: 0, splitTriggerSize: 10 }
}

export function themeConfig(dark: boolean, accent: string): ThemeConfig {
  return {
    cssVar: true,
    hashed: false,
    algorithm: [dark ? theme.darkAlgorithm : theme.defaultAlgorithm],
    components: COMPONENTS,
    token: {
      colorPrimary: accent,
      fontFamily: 'var(--font-family)',
      // dims the page behind modals: darker in dark mode, lighter in light mode
      colorBgMask: dark ? 'rgba(0,0,0,0.7)' : 'rgba(255,255,255,0.8)',
      motionDurationMid: '100ms'
    }
  }
}

/** antd configuration for the app theme, accent colour and UI language, plus antd's App context. */
const AntdProvider = ({ children }: PropsWithChildren) => {
  const { language, userTheme } = useSettings()
  const { theme: mode } = useTheme()
  const dark = mode === 'dark'
  const config = useMemo(() => themeConfig(dark, userTheme.colorPrimary), [dark, userTheme.colorPrimary])

  return (
    <ConfigProvider locale={antdLocale(language)} theme={config}>
      <AntdApp>{children}</AntdApp>
    </ConfigProvider>
  )
}

export default AntdProvider
