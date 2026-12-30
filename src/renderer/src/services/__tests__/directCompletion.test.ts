/**
 * One-shot completions: what is sent to the provider, and how a failure reaches the caller and the user
 * (the server's error details, the quota and no-model dialogs). The provider client is a mock: no network.
 */
import type { Model } from '@renderer/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  calls: [] as Array<{ modelId: string; params: any; config: any }>,
  reply: '  answer \n',
  fails: null as unknown,
  quotaDialog: vi.fn(async () => true),
  noModelDialog: vi.fn(async () => true)
}))

vi.mock('@renderer/services/AssistantService', () => ({
  getProviderByModel: (model: Model) => ({ id: model.provider, type: 'openai' }),
  getDefaultAssistant: () => ({ id: 'default', prompt: 'default prompt', settings: {} })
}))
vi.mock('@renderer/config/models', () => ({ isSupportTemperatureModel: () => true }))
vi.mock('@renderer/aiCore/index_new', () => ({
  default: class {
    async completions(modelId: string, params: unknown, config: unknown) {
      h.calls.push({ modelId, params, config })
      if (h.fails) {
        // like the SDK: the request's error goes to onError, the text promise rejects with its own
        ;(params as { onError: (event: { error: unknown }) => void }).onError({ error: h.fails })
        throw new Error('No output generated. Check the stream for errors.')
      }
      return { getText: () => h.reply }
    }
  }
}))
vi.mock('../EasyIdeaAiQuotaDialogService', () => ({
  showEasyIdeaNoValidModelConfiguredDialog: h.noModelDialog,
  showEasyIdeaTrialQuotaExceededDialog: h.quotaDialog
}))

import { completeDirectly, withServerDetails } from '../directCompletion'

const model = { id: 'm1', name: 'm1', provider: 'p1', group: 'g' } as Model
const ask = { model, callType: 'test', systemPrompt: 'S', userPrompt: 'U' }

beforeEach(() => {
  h.calls = []
  h.fails = null
  h.quotaDialog.mockClear()
  h.noModelDialog.mockClear()
})

describe('completeDirectly', () => {
  it('sends the two prompts without an output limit of its own and trims the answer', async () => {
    expect(await completeDirectly(ask)).toBe('answer')
    expect(h.calls[0].params).toEqual({
      system: 'S',
      prompt: 'U',
      temperature: 0.2,
      onError: expect.any(Function)
    })
    expect(h.calls[0].config).toMatchObject({ callType: 'test', isSupportedToolUse: false, enableWebSearch: false })
    await completeDirectly({ ...ask, maxOutputTokens: 100 })
    expect(h.calls[1].params.maxOutputTokens).toBe(100)
  })

  it('throws without a model, before any request', async () => {
    await expect(completeDirectly({ ...ask, model: undefined })).rejects.toThrow('No valid model configured')
    expect(h.calls).toHaveLength(0)
  })

  it('passes the server’s error details on and shows dialogs only for what the user asked for', async () => {
    h.fails = Object.assign(new Error('Payment Required'), {
      responseBody: JSON.stringify({ error: 'QUOTA_EXCEEDED', message: '今日额度已用完' })
    })
    await expect(completeDirectly(ask)).rejects.toMatchObject({
      errorCode: 'QUOTA_EXCEEDED',
      userMessage: '今日额度已用完'
    })
    expect(h.quotaDialog).not.toHaveBeenCalled()

    await expect(completeDirectly({ ...ask, showDialogs: true })).rejects.toThrow('Payment Required')
    expect(h.quotaDialog).toHaveBeenCalledWith(h.fails)

    const controller = new AbortController()
    controller.abort()
    h.quotaDialog.mockClear()
    await expect(completeDirectly({ ...ask, showDialogs: true, signal: controller.signal })).rejects.toThrow()
    expect(h.quotaDialog).not.toHaveBeenCalled()
  })
})

describe('withServerDetails', () => {
  it('finds the answer on a nested error and leaves other errors alone', () => {
    const retried = Object.assign(new Error('Failed after 3 attempts'), {
      lastError: { responseBody: '{"error":"DAILY_TRIAL_QUOTA_EXCEEDED"}' }
    })
    expect(withServerDetails(retried)).toMatchObject({ errorCode: 'DAILY_TRIAL_QUOTA_EXCEEDED' })
    const html = Object.assign(new Error('Bad gateway'), { responseBody: '<html>' })
    expect(withServerDetails(html)).toBe(html)
    expect(withServerDetails('plain text').message).toBe('plain text')
  })
})
