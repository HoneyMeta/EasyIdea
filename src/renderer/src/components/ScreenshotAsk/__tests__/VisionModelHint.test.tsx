import type { Model } from '@renderer/types'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key })
}))
vi.mock('@renderer/components/Avatar/ModelAvatar', () => ({ default: () => <i data-testid="avatar" /> }))

const model = (id: string, extra: Partial<Model> = {}): Model => ({ id, name: id, provider: 'p', group: 'g', ...extra })

const sees = model('gpt-4o')
const textOnly = model('deepseek-chat')
const markedSeeing = model('my-model', { capabilities: [{ type: 'vision', isUserSelected: true }] })
const markedBlind = model('gpt-4o-mini', { capabilities: [{ type: 'vision', isUserSelected: false }] })

vi.mock('@renderer/hooks/useProvider', () => ({
  useProviders: () => ({
    providers: [{ id: 'p', name: 'P', type: 'openai', models: [sees, textOnly, markedSeeing, markedBlind] }]
  })
}))

import VisionModelHint, { hasImageAttachment } from '../VisionModelHint'

afterEach(cleanup)

describe('hasImageAttachment', () => {
  it('finds pictures by type or by extension', () => {
    expect(hasImageAttachment([])).toBe(false)
    expect(hasImageAttachment([{ type: 'file' }, { type: 'document', ext: '.pdf' }])).toBe(false)
    expect(hasImageAttachment([{ type: 'file' }, { type: 'image' }])).toBe(true)
    expect(hasImageAttachment([{ type: 'other', ext: '.PNG' }])).toBe(true)
  })
})

describe('VisionModelHint', () => {
  const show = (props: Partial<Parameters<typeof VisionModelHint>[0]> = {}) =>
    render(<VisionModelHint model={textOnly} hasImage onSelectModel={() => undefined} {...props} />)

  it('shows only when a picture goes to a model that cannot see pictures', () => {
    expect(show().getByTestId('vision-model-hint').textContent).toContain('screenshot.vision_hint.text')
    cleanup()
    expect(show({ model: markedBlind }).queryByTestId('vision-model-hint')).not.toBeNull()
    cleanup()
    for (const props of [
      { hasImage: false },
      { model: sees },
      { model: markedSeeing },
      // no model chosen: the message goes to EasyIdea's own model, which sees pictures
      { model: { id: '', name: '', provider: '', group: '' } },
      { model: null }
    ]) {
      expect(show(props).queryByTestId('vision-model-hint')).toBeNull()
      cleanup()
    }
  })

  it('lists the models that can see pictures and switches to the one picked', async () => {
    const onSelectModel = vi.fn()
    show({ onSelectModel })
    fireEvent.click(screen.getByText('screenshot.vision_hint.switch'))
    await waitFor(() => expect(screen.getByTitle('gpt-4o')).toBeTruthy())
    expect(screen.getByTitle('my-model')).toBeTruthy()
    expect(screen.queryByTitle('deepseek-chat')).toBeNull()
    expect(screen.queryByTitle('gpt-4o-mini')).toBeNull()
    fireEvent.click(screen.getByTitle('my-model'))
    expect(onSelectModel).toHaveBeenCalledWith(markedSeeing)
  })
})
