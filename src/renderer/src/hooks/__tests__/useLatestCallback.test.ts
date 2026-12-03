import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { useLatestCallback } from '../useLatestCallback'

describe('useLatestCallback', () => {
  it('keeps one function identity that calls the callback of the latest render', () => {
    const { result, rerender } = renderHook(({ dir }) => useLatestCallback((name: string) => `${dir}/${name}`), {
      initialProps: { dir: '' }
    })
    const first = result.current
    expect(first('diagram.drawio')).toBe('/diagram.drawio')

    rerender({ dir: 'F:/p/datahub/item' })
    expect(result.current).toBe(first)
    // a library holding on to the first function now reaches the current closure
    expect(first('diagram.drawio')).toBe('F:/p/datahub/item/diagram.drawio')
  })
})
