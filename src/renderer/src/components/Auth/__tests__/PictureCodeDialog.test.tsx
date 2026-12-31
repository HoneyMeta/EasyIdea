import '@testing-library/jest-dom/vitest'

import i18n from '@renderer/i18n'
import AuthService from '@renderer/services/AuthService'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const PICTURE = { id: 'p1', image: 'data:image/png;base64,AAAA' }
const NEXT = { id: 'p2', image: 'data:image/png;base64,BBBB' }

const asked = (pictureCode: object, reason = 'MISSING') => ({
  ok: false,
  json: async () => ({ error: 'PICTURE_CODE_REQUIRED', reason, message: '请更新 EasyIdea', pictureCode })
})
const sent = { ok: true, json: async () => ({ success: true }) }

const request = vi.fn()
const bodies = () => request.mock.calls.map(([, init]) => JSON.parse(init.body))
const picture = () => screen.findByAltText(i18n.t('auth.picture_code_alt'))
const field = () => screen.getByRole('textbox')
const pressEnter = () => {
  fireEvent.keyDown(field(), { key: 'Enter' })
  fireEvent.keyUp(field(), { key: 'Enter' })
}
const type = (text: string) => fireEvent.change(field(), { target: { value: text } })

describe('the picture code before a verification code', () => {
  const realFetch = globalThis.fetch
  beforeEach(() => {
    request.mockReset()
    globalThis.fetch = request
  })
  afterEach(async () => {
    globalThis.fetch = realFetch
    // the dialog takes its own root away once it has closed
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 3000 })
  })

  it('is not shown when the server just sends the code', async () => {
    request.mockResolvedValue(sent)
    expect(await AuthService.sendCode('a@b.co', 'LOGIN')).toEqual({ success: true })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(bodies()).toEqual([{ identifier: 'a@b.co', type: 'LOGIN', app: 'easyidea' }])
  })

  it('is asked for, and a new one follows a wrong answer', async () => {
    request
      .mockResolvedValueOnce(asked(PICTURE))
      .mockResolvedValueOnce(asked(NEXT, 'WRONG'))
      .mockResolvedValueOnce(sent)
    const result = AuthService.sendCode('a@b.co', 'LOGIN')

    expect(await picture()).toHaveAttribute('src', PICTURE.image)
    expect(screen.getByRole('alert')).toBeEmptyDOMElement()
    type('ab')
    pressEnter()
    expect(request).toHaveBeenCalledOnce() // too short to send

    type('abcd')
    pressEnter()
    await waitFor(async () => expect(await picture()).toHaveAttribute('src', NEXT.image))
    expect(screen.getByRole('alert')).toHaveTextContent(i18n.t('auth.picture_code_wrong'))
    expect(field()).toHaveValue('')

    type('hk7p')
    fireEvent.click(screen.getByRole('button', { name: i18n.t('auth.send_code') }))
    expect(await result).toEqual({ success: true })
    expect(bodies().map((body) => body.pictureCode)).toEqual([
      undefined,
      { id: 'p1', answer: 'abcd' },
      { id: 'p2', answer: 'hk7p' }
    ])
  })

  it('shows another picture on request, without calling the answer wrong', async () => {
    request
      .mockResolvedValueOnce(asked(PICTURE))
      .mockResolvedValueOnce(asked(NEXT))
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'RATE_LIMITED', message: 'later' }) })
    const result = AuthService.sendCode('13800000000', 'LOGIN')
    await picture()
    fireEvent.click(screen.getByText(i18n.t('auth.picture_code_another')))
    await waitFor(async () => expect(await picture()).toHaveAttribute('src', NEXT.image))
    expect(screen.getByRole('alert')).toBeEmptyDOMElement()
    // any other refusal closes the window and reaches the caller
    type('hk7p')
    pressEnter()
    expect(await result).toEqual({ success: false, message: 'later' })
  })

  it('sends nothing when it is cancelled', async () => {
    request.mockResolvedValueOnce(asked(PICTURE))
    const result = AuthService.sendCode('13800000000', 'LOGIN')
    await picture()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.cancel') }))
    expect(await result).toEqual({ success: false, message: i18n.t('auth.picture_code_cancelled') })
    expect(request).toHaveBeenCalledOnce()
  })

  it('reports a lost connection', async () => {
    request.mockResolvedValueOnce(asked(PICTURE)).mockRejectedValueOnce(new TypeError('offline'))
    const result = AuthService.sendCode('13800000000', 'LOGIN')
    await picture()
    type('hk7p')
    pressEnter()
    expect(await result).toEqual({ success: false, message: 'Network error' })
  })
})
