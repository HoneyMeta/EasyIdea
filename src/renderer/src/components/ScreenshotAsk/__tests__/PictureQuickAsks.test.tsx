import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key })
}))

import PictureQuickAsks, { PICTURE_QUICK_ASKS } from '../PictureQuickAsks'

afterEach(cleanup)

describe('PictureQuickAsks', () => {
  it('shows only while a picture is attached and nothing is typed', () => {
    for (const [hasImage, draft, shown] of [
      [true, '', true],
      [true, '  \n', true],
      [true, '这是什么', false],
      [false, '', false]
    ] as const) {
      render(<PictureQuickAsks hasImage={hasImage} draft={draft} onAsk={() => undefined} />)
      expect(screen.queryByTestId('picture-quick-asks') !== null).toBe(shown)
      cleanup()
    }
  })

  it('asks the question of the button that was clicked', () => {
    const onAsk = vi.fn()
    render(<PictureQuickAsks hasImage draft="" onAsk={onAsk} />)
    expect(screen.getAllByRole('button')).toHaveLength(PICTURE_QUICK_ASKS.length)
    fireEvent.click(screen.getByText('screenshot.quick.latex_label'))
    expect(onAsk).toHaveBeenCalledExactlyOnceWith('screenshot.quick.latex_prompt')
  })

  it('does nothing while the input cannot send', () => {
    const onAsk = vi.fn()
    render(<PictureQuickAsks hasImage draft="" disabled onAsk={onAsk} />)
    fireEvent.click(screen.getByText('screenshot.quick.explain_label'))
    expect(onAsk).not.toHaveBeenCalled()
  })
})
