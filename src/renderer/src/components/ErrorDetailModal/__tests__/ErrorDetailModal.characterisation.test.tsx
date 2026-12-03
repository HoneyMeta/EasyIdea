/**
 * Characterisation of the error details modal (message error blocks, model and provider checks):
 * the diagnostic header, the fields shown for plain errors and for each AI SDK error kind, large
 * data truncation, the highlighted cause, and copying the details. Recorded on the code inherited
 * from the fork.
 */
import i18n from '@renderer/i18n'
import type { SerializedError } from '@renderer/types/error'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/components/CodeViewer', () => ({
  default: ({ value, language, expanded, className }: any) => (
    <pre data-code-viewer={language} data-expanded={String(expanded)} className={className}>
      {value}
    </pre>
  )
}))
vi.mock('@renderer/context/CodeStyleProvider', () => ({
  useCodeStyle: () => ({
    highlightCode: async (code: string, language: string) =>
      `<code data-highlighted="${language}">${code.replace(/</g, '&lt;')}</code>`
  })
}))

import ErrorDetailModal, { ErrorDetailModal as NamedErrorDetailModal } from '..'

const base = { stack: null, cause: null }

/** One error of each kind the modal knows, as serializeError would produce them. */
const AI_SDK_ERRORS: Record<string, SerializedError> = {
  apiCall: {
    ...base,
    name: 'AI_APICallError',
    message: 'Bad Request',
    stack: 'Error: Bad Request\n    at call (api.ts:1:1)',
    cause: '{"detail":"quota exceeded"}',
    url: 'https://api.example.com/v1/chat/completions',
    requestBodyValues: { model: 'gpt-x', messages: [{ role: 'user', content: 'hi' }] },
    statusCode: 400,
    responseHeaders: { 'content-type': 'application/json' },
    responseBody: '{"error":{"message":"quota exceeded"}}',
    isRetryable: false,
    data: { error: { code: 'quota' } }
  },
  download: {
    ...base,
    name: 'AI_DownloadError',
    message: 'fetch failed',
    url: 'https://x/y.png',
    statusCode: 404,
    statusText: 'Not Found'
  },
  invalidArgument: {
    ...base,
    name: 'AI_InvalidArgumentError',
    message: 'bad temperature',
    parameter: 'temperature',
    value: 7
  },
  invalidDataContent: { ...base, name: 'AI_InvalidDataContentError', message: 'bad data', content: { bytes: 3 } },
  invalidMessageRole: { ...base, name: 'AI_InvalidMessageRoleError', message: 'bad role', role: 'robot' },
  invalidPrompt: { ...base, name: 'AI_InvalidPromptError', message: 'bad prompt', prompt: { system: 1 } },
  invalidToolInput: {
    ...base,
    name: 'AI_InvalidToolInputError',
    message: 'bad input',
    toolName: 'search',
    toolInput: '{"q":'
  },
  jsonParse: { ...base, name: 'AI_JSONParseError', message: 'bad json', text: '{"a":' },
  messageConversion: {
    ...base,
    name: 'AI_MessageConversionError',
    message: 'bad message',
    originalMessage: { role: 'x' }
  },
  noObjectGenerated: {
    ...base,
    name: 'AI_NoObjectGeneratedError',
    message: 'no object',
    text: 'partial',
    response: { id: 'r1' },
    usage: { inputTokens: 3 },
    finishReason: 'length'
  },
  noSuchModel: { ...base, name: 'AI_NoSuchModelError', message: 'no model', modelId: 'm1', modelType: 'languageModel' },
  noSuchProvider: {
    ...base,
    name: 'AI_NoSuchProviderError',
    message: 'no provider',
    modelId: 'm1',
    modelType: 'languageModel',
    providerId: 'p1',
    availableProviders: ['openai', 'anthropic']
  },
  noSuchTool: {
    ...base,
    name: 'AI_NoSuchToolError',
    message: 'no tool',
    toolName: 'search',
    availableTools: ['fetch', 'read']
  },
  noSuchToolWithoutList: {
    ...base,
    name: 'AI_NoSuchToolError',
    message: 'no tool',
    toolName: 'search',
    availableTools: null
  },
  retry: {
    ...base,
    name: 'AI_RetryError',
    message: 'gave up',
    reason: 'maxRetriesExceeded',
    lastError: { message: 'timeout' },
    errors: [{ message: 'timeout' }, 'refused']
  },
  toolCallRepair: {
    ...base,
    name: 'AI_ToolCallRepairError',
    message: 'repair failed',
    originalError: {
      name: 'AI_NoSuchToolError',
      message: 'x',
      stack: null,
      cause: null,
      toolName: 't',
      availableTools: null
    }
  },
  typeValidation: { ...base, name: 'AI_TypeValidationError', message: 'invalid', value: { a: 1 } },
  unsupported: { ...base, name: 'AI_UnsupportedFunctionalityError', message: 'nope', functionality: 'images' },
  providerSpecific: { ...base, name: 'ProviderSpecificError', message: 'vendor said no', provider: 'acme' },
  noSpeechGenerated: { ...base, name: 'AI_NoSpeechGeneratedError', message: 'silent', responses: ['a', 'b'] },
  tooManyEmbeddings: {
    ...base,
    name: 'AI_TooManyEmbeddingValuesForCallError',
    message: 'too many',
    provider: 'openai',
    modelId: 'emb',
    maxEmbeddingsPerCall: 2048,
    values: [1, 2]
  }
}

/**
 * The label and value text of every field below the header, in order. A field is an element with a
 * label (text with a colon, at most a badge inside) and a value.
 */
function fields(): string[] {
  const body = document.querySelector('.ant-modal-body')!
  const details = body.firstElementChild!.lastElementChild!
  const out: string[] = []
  const walk = (element: Element) => {
    const children = Array.from(element.children)
    const isField = children.length === 2 && /:/.test(children[0].textContent ?? '') && children[0].children.length <= 1
    if (isField) {
      const [label, value] = children
      const viewer = value.matches('pre[data-code-viewer]') ? `[code ${value.getAttribute('data-code-viewer')}] ` : ''
      const html = value.querySelector('[data-highlighted]')
      const highlighted = html ? `[highlighted ${html.getAttribute('data-highlighted')}] ` : ''
      out.push(`${label.textContent} ${viewer}${highlighted}${value.textContent}`)
      return
    }
    children.forEach(walk)
  }
  walk(details)
  return out
}

async function show(error?: SerializedError) {
  const onClose = vi.fn()
  render(<ErrorDetailModal open onClose={onClose} error={error} />)
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5))
  })
  return { onClose }
}

const header = () => {
  const body = document.querySelector('.ant-modal-body')!
  return (body.firstElementChild!.firstElementChild!.textContent ?? '').trim()
}

beforeAll(async () => {
  await i18n.changeLanguage('cimode')
})

const toast = { addToast: vi.fn(), info: vi.fn(), success: vi.fn() }
const writeText = vi.fn(async () => undefined)

beforeEach(() => {
  Object.values(toast).forEach((fn) => fn.mockReset())
  writeText.mockClear()
  ;(window as any).toast = toast
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('error detail modal', () => {
  it('is exported both ways', () => {
    expect(NamedErrorDetailModal).toBe(ErrorDetailModal)
  })

  it('says so when there is no error', async () => {
    await show(undefined)
    expect(header()).toBe('error.diagnosticTitleerror.unknownerror.diagnosticEmpty')
    expect(document.querySelector('.ant-modal-body')!.textContent).toContain('error.unknown')
  })

  it('lists the name, message and stack of a plain error', async () => {
    await show({ name: 'TypeError', message: 'x is undefined', stack: 'TypeError: x\n    at f (a.js:1:1)' })
    expect(header()).toBe('error.diagnosticTitleTypeErrorx is undefined')
    expect(fields()).toMatchSnapshot()
  })

  it('shows the status of a failed request in the badge', async () => {
    await show({ name: 'HttpError', message: '', stack: null, status: 503 })
    expect(header()).toBe('error.diagnosticTitleHttpError / 503error.unknown')
    cleanup()
    await show({ name: null, message: 'boom', stack: null })
    expect(header()).toBe('error.diagnosticTitleerror.diagnosticBadgeboom')
  })

  it.each(Object.keys(AI_SDK_ERRORS))('lists the fields of %s', async (kind) => {
    await show(AI_SDK_ERRORS[kind])
    expect({ header: header(), fields: fields() }).toMatchSnapshot()
  })

  it('keeps a cause that is not JSON as it is', async () => {
    await show({ ...AI_SDK_ERRORS.jsonParse, cause: 'socket hang up' })
    expect(fields().at(-1)).toBe('error.cause: socket hang up')
  })

  it('truncates large data and replaces large base64 data', async () => {
    const big = 'x'.repeat(100_001)
    const image = `data:image/png;base64,${'A'.repeat(100_001)}`
    await show({ ...AI_SDK_ERRORS.apiCall, responseBody: big, cause: image, data: 'small' })
    const shown = fields()
    const response = shown.find((line) => line.startsWith('error.responseBody'))!
    expect(response.length).toBeLessThan(100_200)
    expect(response.endsWith('... [error.truncated]')).toBe(true)
    expect(response.startsWith('error.responseBody:error.truncatedBadge [code json] xxx')).toBe(true)
    expect(shown.find((line) => line.startsWith('error.cause'))).toBe(
      'error.cause:error.truncatedBadge [error.base64DataTruncated]'
    )
    cleanup()
    await show({ ...AI_SDK_ERRORS.apiCall, responseBody: image })
    expect(fields().find((line) => line.startsWith('error.responseBody'))).toBe(
      'error.responseBody:error.truncatedBadge [error.base64DataTruncated]'
    )
  })

  it('copies the formatted details', async () => {
    await show(AI_SDK_ERRORS.invalidMessageRole)
    fireEvent.click(screen.getByText('error.copyDiagnostic'))
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText.mock.calls[0]).toMatchSnapshot('ai sdk error')
    expect([...toast.addToast.mock.calls, ...toast.info.mock.calls]).toEqual([[{ title: 'message.copied' }]])
    cleanup()
    await show({ name: 'TypeError', message: 'x', stack: 'at f' })
    fireEvent.click(screen.getByText('error.copyDiagnostic'))
    expect(writeText.mock.calls[1]).toMatchSnapshot('plain error')
  })

  it('closes from its button', async () => {
    const { onClose } = await show(AI_SDK_ERRORS.download)
    fireEvent.click(screen.getByText('common.close'))
    expect(onClose).toHaveBeenCalledTimes(1)
    const footer = Array.from(document.querySelectorAll('.ant-modal-footer button')).map((b) => b.textContent)
    expect(footer).toEqual(['error.copyDiagnostic', 'common.close'])
  })
})
