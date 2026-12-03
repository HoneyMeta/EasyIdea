import { describe, expect, it } from 'vitest'

import { normalizeIdeaText } from '../normalizeIdeaText'

describe('normalizeIdeaText', () => {
  it('renders AI-escaped line breaks as real line breaks', () => {
    expect(normalizeIdeaText('第一段\\n\\n第二段')).toBe('第一段\n\n第二段')
    expect(normalizeIdeaText('第一段\\r\\n第二段')).toBe('第一段\n第二段')
  })

  it('does not corrupt LaTeX commands that start with n', () => {
    expect(normalizeIdeaText('梯度为 $\\nabla f(x)$')).toBe('梯度为 $\\nabla f(x)$')
    expect(normalizeIdeaText('梯度为 $\\nabla_x f(x) \\neq 0$')).toBe('梯度为 $\\nabla_x f(x) \\neq 0$')
  })
})
