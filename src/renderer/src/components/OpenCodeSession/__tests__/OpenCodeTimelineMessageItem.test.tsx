import { fireEvent, render, screen } from '@testing-library/react'
import { Dropdown } from 'antd'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/hooks/useSettings', () => ({ useSettings: () => ({ fontSize: 14, messageFont: 'system' }) }))
vi.mock('@renderer/pages/home/Messages/OpenCodeAwareMessageBody', () => ({ default: () => null }))
vi.mock('@renderer/pages/project/shared/OpenCodeMessageParts', () => ({
  default: ({ content }: { content?: string }) => <div>{content}</div>
}))

import OpenCodeTimelineMessageItem, { formatOpenCodeTimelineTimestamp } from '../OpenCodeTimelineMessageItem'

describe('formatOpenCodeTimelineTimestamp', () => {
  const sent = new Date(2026, 10, 29, 17, 5)

  it('keeps the Chinese date in the Chinese UI', () => {
    expect(formatOpenCodeTimelineTimestamp(sent, 'zh-CN')).toBe('2026年11月29日 17:05')
  })

  it('formats the date in the English UI without Chinese characters', () => {
    const label = formatOpenCodeTimelineTimestamp(sent, 'en-US')
    expect(label).not.toMatch(/[一-鿿]/)
    expect(label).toContain('Nov')
    expect(label).toContain('2026')
    expect(label).toContain('17:05')
  })

  it('shows nothing for a missing or broken time', () => {
    expect(formatOpenCodeTimelineTimestamp(undefined, 'en-US')).toBe('')
    expect(formatOpenCodeTimelineTimestamp('not a date', 'en-US')).toBe('')
  })
})

describe('OpenCodeTimelineMessageItem', () => {
  // the module chat wraps every message in a right-click menu (copy, delete, ...)
  it.each(['user', 'assistant'] as const)(
    'opens the right-click menu of a wrapping Dropdown (%s message)',
    async (role) => {
      render(
        <Dropdown trigger={['contextMenu']} menu={{ items: [{ key: 'delete', label: 'Delete message' }] }}>
          <OpenCodeTimelineMessageItem kind="parts" role={role} content="hello there" showTimestamp={false} />
        </Dropdown>
      )

      fireEvent.contextMenu(screen.getByText('hello there'))

      expect(await screen.findByText('Delete message')).toBeInTheDocument()
    }
  )
})
