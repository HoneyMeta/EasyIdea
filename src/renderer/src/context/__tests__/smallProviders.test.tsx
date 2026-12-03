import { render } from '@testing-library/react'
import { theme as antdTheme } from 'antd'
import enUS from 'antd/locale/en_US'
import zhCN from 'antd/locale/zh_CN'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const captured = vi.hoisted(() => ({ config: null as any, forward: null as any }))
const env = vi.hoisted(() => ({ theme: 'light', language: 'zh-CN', colorPrimary: '#00b96b' }))

vi.mock('@renderer/hooks/useSettings', () => ({
  useSettings: () => ({ language: env.language, userTheme: { colorPrimary: env.colorPrimary } })
}))
vi.mock('../ThemeProvider', () => ({ useTheme: () => ({ theme: env.theme }) }))
vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<Record<string, any>>()
  return {
    ...actual,
    ConfigProvider: ({ children, ...props }: any) => {
      captured.config = props
      return children
    },
    App: ({ children }: any) => children
  }
})
vi.mock('styled-components', async (importOriginal) => {
  const actual = await importOriginal<Record<string, any>>()
  return {
    ...actual,
    StyleSheetManager: ({ children, shouldForwardProp }: any) => {
      captured.forward = shouldForwardProp
      return children
    }
  }
})

import AntdProvider from '../AntdProvider'
import StyleSheetManager from '../StyleSheetManager'

beforeEach(() => {
  Object.assign(env, { theme: 'light', language: 'zh-CN', colorPrimary: '#00b96b' })
})

describe('AntdProvider', () => {
  const themeConfig = () => {
    render(<AntdProvider>x</AntdProvider>)
    return captured.config
  }

  it('passes the same component and token settings as before', () => {
    const { algorithm, ...rest } = themeConfig().theme
    expect(algorithm).toEqual([antdTheme.defaultAlgorithm])
    expect(rest).toMatchSnapshot()
  })

  it('switches algorithm and mask for dark mode and follows the accent colour', () => {
    Object.assign(env, { theme: 'dark', colorPrimary: '#ff0000' })
    const config = themeConfig().theme
    expect(config.algorithm).toEqual([antdTheme.darkAlgorithm])
    expect(config.token).toMatchObject({ colorPrimary: '#ff0000', colorBgMask: 'rgba(0,0,0,0.7)' })
  })

  it('uses the antd locale of the UI language, Chinese for anything else', () => {
    expect(themeConfig().locale).toBe(zhCN)
    env.language = 'en-US'
    expect(themeConfig().locale).toBe(enUS)
    env.language = 'ja-JP'
    expect(themeConfig().locale).toBe(zhCN)
  })
})

describe('StyleSheetManager', () => {
  it('forwards only valid DOM props to elements and drops $-props on components', () => {
    render(<StyleSheetManager>x</StyleSheetManager>)
    const forward = captured.forward as (prop: string, element: unknown) => boolean
    expect(forward('href', 'a')).toBe(true)
    expect(forward('data-id', 'div')).toBe(true)
    expect(forward('active', 'div')).toBe(false)
    expect(forward('$active', 'div')).toBe(false)
    const Component = () => null
    expect(forward('active', Component)).toBe(true)
    expect(forward('$active', Component)).toBe(false)
    expect(forward('$', Component)).toBe(false)
  })
})
