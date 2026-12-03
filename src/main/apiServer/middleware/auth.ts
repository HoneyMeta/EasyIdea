/**
 * Access check for everything under /v1.
 *
 * A client proves it knows the server's access key either with `x-api-key: <key>` or with
 * `Authorization: Bearer <key>`. When both headers are sent, only `x-api-key` is looked at.
 * Missing or malformed credentials get 401; a well-formed but wrong key gets 403.
 */
import { timingSafeEqual } from 'node:crypto'

import type { RequestHandler, Response } from 'express'

import { config } from '../config'

const BEARER_PREFIX = /^Bearer\s+/i

type Presented = { key: string } | { problem: string }

function fromApiKeyHeader(raw: string): Presented {
  const key = raw.trim()
  return key ? { key } : { problem: 'Unauthorized: empty x-api-key' }
}

function fromAuthorizationHeader(raw: string): Presented {
  const value = raw.trim()
  if (!BEARER_PREFIX.test(value)) return { problem: 'Unauthorized: invalid authorization format' }
  const key = value.replace(BEARER_PREFIX, '').trim()
  return key ? { key } : { problem: 'Unauthorized: empty bearer token' }
}

/** Constant-time comparison; inputs of different byte length never match. */
function matchesKey(candidate: string, expected: string): boolean {
  const a = Buffer.from(candidate)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

const refuse = (res: Response, status: 401 | 403, error: string) => res.status(status).json({ error })

export const authMiddleware: RequestHandler = async (req, res, next) => {
  const apiKeyHeader = req.header('x-api-key') || ''
  const authorizationHeader = req.header('authorization') || ''
  if (!apiKeyHeader && !authorizationHeader) {
    refuse(res, 401, 'Unauthorized: missing credentials')
    return
  }

  const { apiKey: expected } = await config.get()
  if (!expected) {
    refuse(res, 403, 'Forbidden')
    return
  }

  const presented = apiKeyHeader ? fromApiKeyHeader(apiKeyHeader) : fromAuthorizationHeader(authorizationHeader)
  if ('problem' in presented) {
    refuse(res, 401, presented.problem)
    return
  }
  if (!matchesKey(presented.key, expected)) {
    refuse(res, 403, 'Forbidden')
    return
  }
  next()
}
