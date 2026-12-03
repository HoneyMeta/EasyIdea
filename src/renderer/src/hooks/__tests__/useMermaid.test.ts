import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => ({ theme: 'light', initialize: vi.fn() }))

vi.mock('@renderer/context/ThemeProvider', () => ({ useTheme: () => ({ theme: env.theme }) }))
vi.mock('mermaid', () => ({ default: { initialize: env.initialize, render: vi.fn() } }))

import { useMermaid } from '../useMermaid'

beforeEach(() => {
  env.theme = 'light'
  env.initialize.mockClear()
})

describe('useMermaid', () => {
  it('loads mermaid once and configures it for the current theme', async () => {
    const { result } = renderHook(() => useMermaid())
    expect(result.current.isLoading).toBe(true)
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(env.initialize).toHaveBeenCalledWith({ startOnLoad: false, theme: 'default' })
    expect(result.current.error).toBeNull()
    expect(result.current.forceRenderKey).toBe(1)

    const second = renderHook(() => useMermaid())
    await waitFor(() => expect(second.result.current.isLoading).toBe(false))
    expect(second.result.current.mermaid).toBe(result.current.mermaid)
    expect(result.current.mermaid.initialize).toBe(env.initialize)
  })

  it('reconfigures and asks for a re-render when the theme changes', async () => {
    const { result, rerender } = renderHook(() => useMermaid())
    await waitFor(() => expect(result.current.forceRenderKey).toBe(1))
    env.theme = 'dark'
    rerender()
    await waitFor(() => expect(result.current.forceRenderKey).toBe(2))
    expect(env.initialize).toHaveBeenLastCalledWith({ startOnLoad: false, theme: 'dark' })
  })
})
