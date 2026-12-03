/**
 * `POST /v1/chat/completions`, OpenAI-compatible, for the ResearchClaw bridge model only.
 *
 * The OpenClaw gateway is the one client: ResearchClaw's DingTalk "OpenClaw AI employee" mode points it
 * here. Any other model name is refused with 400; this server does not proxy to model providers.
 */
import type { Request, Response } from 'express'
import express from 'express'

import { loggerService } from '../../services/LoggerService'
import {
  askResearchClaw,
  type BridgeRequest,
  BridgeRequestError,
  isResearchClawBridgeModel,
  toChunkStream,
  toCompletion
} from '../services/researchClawBridge'

const log = loggerService.withContext('ApiServerChatRoutes')

interface ApiFailure {
  status: number
  body: { error: { message: string; type: string; code: string } }
}

const failure = (status: number, type: string, code: string, message: string): ApiFailure => ({
  status,
  body: { error: { message, type, code } }
})

/** Error text → HTTP status, OpenAI error type and code. The first matching rule wins. */
const ERROR_RULES: Array<{ pattern: RegExp; status: number; type: string; code: string }> = [
  { pattern: /API key|authentication/, status: 401, type: 'authentication_error', code: 'invalid_api_key' },
  { pattern: /rate limit|quota/, status: 429, type: 'rate_limit_error', code: 'rate_limit_exceeded' },
  { pattern: /timeout|connection/, status: 502, type: 'server_error', code: 'upstream_error' }
]

function toFailure(error: unknown): ApiFailure {
  if (error instanceof BridgeRequestError) {
    log.warn('Rejected a malformed chat completion request', { problems: error.problems })
    return failure(400, 'invalid_request_error', 'validation_failed', error.problems.join('; '))
  }
  if (!(error instanceof Error)) {
    log.error('Chat completion failed with a non-Error value', { error })
    return failure(500, 'server_error', 'internal_error', 'Internal server error')
  }
  log.error('Chat completion failed', { error })
  const rule = ERROR_RULES.find(({ pattern }) => pattern.test(error.message))
  const message = error.message || 'Internal server error'
  return rule
    ? failure(rule.status, rule.type, rule.code, message)
    : failure(500, 'server_error', 'internal_error', message)
}

/** Headers of a server-sent-events reply that proxies and Node must not buffer. */
const EVENT_STREAM_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no'
}

/** Writes the bridge reply as server-sent events, ending with `data: [DONE]`. */
async function streamReply(res: Response, reply: Promise<string>, model: string): Promise<void> {
  res.set(EVENT_STREAM_HEADERS)
  res.flushHeaders()
  const event = (data: string) => res.write(`data: ${data}\n\n`)
  try {
    for await (const chunk of toChunkStream(reply, model)) event(JSON.stringify(chunk))
    event('[DONE]')
  } catch (error) {
    log.error('Chat completion stream broke off', { error })
    event(JSON.stringify({ error: { message: 'Stream processing error', type: 'server_error', code: 'stream_error' } }))
  } finally {
    res.end()
  }
}

async function completeChat(req: Request, res: Response): Promise<void> {
  const request = req.body as BridgeRequest | undefined
  if (!request) {
    const missing = failure(400, 'invalid_request_error', 'missing_body', 'Request body is required')
    res.status(missing.status).json(missing.body)
    return
  }

  const wantsStream = Boolean(request.stream)
  const messageCount = Array.isArray(request.messages) ? request.messages.length : 0
  log.debug('Chat completion request', { requestedModel: request.model, messageCount, wantsStream })

  if (!isResearchClawBridgeModel(request.model)) {
    const refused = failure(
      400,
      'invalid_request_error',
      'model_not_available',
      `Model '${String(request.model ?? '')}' is not served here; this endpoint only answers the ResearchClaw bridge model.`
    )
    res.status(refused.status).json(refused.body)
    return
  }

  if (wantsStream) {
    await streamReply(res, askResearchClaw(request), request.model)
    return
  }
  try {
    res.json(toCompletion(await askResearchClaw(request), request.model))
  } catch (error) {
    const answer = toFailure(error)
    res.status(answer.status).json(answer.body)
  }
}

export const chatRoutes = express.Router()
chatRoutes.post('/completions', completeChat)
