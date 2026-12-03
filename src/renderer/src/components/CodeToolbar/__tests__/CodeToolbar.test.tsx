import type { ActionTool } from '@renderer/components/ActionTools'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key })
}))

import { CodeToolbar } from '@renderer/components/CodeToolbar'

const tool = (id: string, type: ActionTool['type'], extra: Partial<ActionTool> = {}): ActionTool => ({
  id,
  type,
  order: 0,
  icon: <i data-icon={id} />,
  tooltip: id,
  ...extra
})

const labels = () => screen.queryAllByRole('button').map((button) => button.getAttribute('aria-label'))

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('CodeToolbar', () => {
  it('renders nothing without visible tools', () => {
    const empty = render(<CodeToolbar tools={[]} />)
    expect(empty.container.innerHTML).toBe('')
    const hidden = render(<CodeToolbar tools={[tool('a', 'core', { visible: () => false })]} />)
    expect(hidden.container.innerHTML).toBe('')
  })

  it('shows tools without a visibility check and those whose check passes', () => {
    render(
      <CodeToolbar
        tools={[
          tool('shown', 'core'),
          tool('hidden', 'core', { visible: () => false }),
          tool('checked', 'core', { visible: () => true })
        ]}
      />
    )
    expect(labels()).toEqual(['shown', 'checked'])
  })

  it('shows a single quick tool directly, before the core tools', () => {
    render(<CodeToolbar tools={[tool('core', 'core'), tool('quick', 'quick')]} />)
    expect(labels()).toEqual(['quick', 'core'])
  })

  it('folds several quick tools behind "more", which toggles them', () => {
    render(<CodeToolbar tools={[tool('q1', 'quick'), tool('q2', 'quick'), tool('c', 'core')]} />)
    expect(labels()).toEqual(['code_block.more', 'c'])
    const more = screen.getByRole('button', { name: 'code_block.more' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    act(() => void fireEvent.click(more))
    expect(labels()).toEqual(['q1', 'q2', 'code_block.more', 'c'])
    expect(more).toHaveAttribute('aria-expanded', 'true')
    expect(more).toHaveClass('active')
    act(() => void fireEvent.keyDown(more, { key: ' ' }))
    expect(labels()).toEqual(['code_block.more', 'c'])
  })

  it('a tool runs on click, Enter and Space, and only those keys', () => {
    const onClick = vi.fn()
    render(<CodeToolbar tools={[tool('a', 'core', { onClick })]} />)
    const button = screen.getByRole('button', { name: 'a' })
    fireEvent.click(button)
    fireEvent.keyDown(button, { key: 'Enter' })
    fireEvent.keyDown(button, { key: ' ' })
    fireEvent.keyDown(button, { key: 'Escape' })
    expect(onClick).toHaveBeenCalledTimes(3)
  })

  it('a tool without onClick can still be pressed', () => {
    render(<CodeToolbar tools={[tool('a', 'core')]} />)
    expect(() => fireEvent.keyDown(screen.getByRole('button', { name: 'a' }), { key: 'Enter' })).not.toThrow()
  })

  it('a tool with entries opens them as a menu', () => {
    const pick = vi.fn()
    render(
      <CodeToolbar
        tools={[
          tool('menu', 'core', {
            tooltip: undefined,
            children: [tool('first', 'core'), tool('second', 'quick', { onClick: pick })]
          })
        ]}
      />
    )
    const trigger = screen.getByRole('button')
    expect(trigger).not.toHaveAttribute('aria-label')
    act(() => void fireEvent.click(trigger))
    const items = Array.from(document.querySelectorAll('.ant-dropdown-menu-item'))
    expect(items.map((item) => item.textContent)).toEqual(['first', 'second'])
    expect(items[1].querySelector('[data-icon="second"]')).not.toBeNull()
    act(() => void fireEvent.click(items[1]))
    expect(pick).toHaveBeenCalledTimes(1)
  })
})
