import type { ThemedToken } from 'shiki/types'
import { describe, expect, it } from 'vitest'

import { getReactStyleFromToken } from '../shiki'

const token = (extra: Partial<ThemedToken> = {}): ThemedToken => ({ content: 'x', offset: 0, ...extra })

describe('React styles from Shiki tokens', () => {
  it('renames the dashed properties React spells in camelCase', () => {
    const style = getReactStyleFromToken(
      token({
        htmlStyle: {
          'font-style': 'italic',
          'font-weight': 'bold',
          'background-color': '#f5f5f5',
          'text-decoration': 'underline',
          color: '#ff0000'
        }
      })
    )
    expect(style).toEqual({
      fontStyle: 'italic',
      fontWeight: 'bold',
      backgroundColor: '#f5f5f5',
      textDecoration: 'underline',
      color: '#ff0000'
    })
  })

  it('passes other properties through unchanged', () => {
    expect(getReactStyleFromToken(token({ htmlStyle: { color: '#123', 'line-height': '1.5' } }))).toEqual({
      color: '#123',
      'line-height': '1.5'
    })
  })

  it('derives the style from colour and font style when there is no htmlStyle', () => {
    const style = getReactStyleFromToken(token({ color: '#00ff00', fontStyle: 1 }))
    expect(style.color).toBe('#00ff00')
    expect(style.fontStyle).toBe('italic')
    expect(getReactStyleFromToken(token())).toEqual({})
  })
})
