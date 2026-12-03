import {
  cloneOpenCodeMessageParts,
  type OpenCodeMessagePart
} from '@renderer/pages/project/plan-mode/openCodeMessageParts'
import type { Message } from '@renderer/types/newMessage'

const EASYIDEA_METADATA_KEY = 'easyidea'
const OPEN_CODE_PARTS_KEY = 'openCodeParts'
const OPEN_CODE_REVIEW_KEY = 'openCodeReview'
const OPEN_CODE_SESSION_ID_KEY = 'openCodeSessionId'

export type OpenCodeReviewDiff = {
  additions: number
  after?: string
  before?: string
  deletions: number
  file: string
  line?: number
  patch?: string
  status?: 'added' | 'deleted' | 'modified'
}

export type OpenCodeReview = {
  diffs: OpenCodeReviewDiff[]
  sessionId?: string
  timestamp?: number
  workingDirectory?: string
}

function getEasyIdeaMetadata(providerMetadata: Message['providerMetadata'] | undefined) {
  if (!providerMetadata || typeof providerMetadata !== 'object' || Array.isArray(providerMetadata)) {
    return undefined
  }

  const metadata = providerMetadata as Record<string, any>
  return metadata[EASYIDEA_METADATA_KEY] &&
    typeof metadata[EASYIDEA_METADATA_KEY] === 'object' &&
    !Array.isArray(metadata[EASYIDEA_METADATA_KEY])
    ? (metadata[EASYIDEA_METADATA_KEY] as Record<string, any>)
    : undefined
}

function isOpenCodeReviewDiff(value: unknown): value is OpenCodeReviewDiff {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }

  const item = value as Record<string, unknown>
  const status = item.status
  return (
    typeof item.file === 'string' &&
    typeof item.additions === 'number' &&
    typeof item.deletions === 'number' &&
    (item.patch === undefined || typeof item.patch === 'string') &&
    (item.before === undefined || typeof item.before === 'string') &&
    (item.after === undefined || typeof item.after === 'string') &&
    (item.line === undefined || typeof item.line === 'number') &&
    (status === undefined || status === 'added' || status === 'deleted' || status === 'modified')
  )
}

function cloneOpenCodeReviewDiff(diff: OpenCodeReviewDiff): OpenCodeReviewDiff {
  return {
    additions: diff.additions,
    ...(diff.after === undefined ? {} : { after: diff.after }),
    ...(diff.before === undefined ? {} : { before: diff.before }),
    deletions: diff.deletions,
    file: diff.file,
    ...(diff.line === undefined ? {} : { line: diff.line }),
    ...(diff.patch === undefined ? {} : { patch: diff.patch }),
    ...(diff.status === undefined ? {} : { status: diff.status })
  }
}

function cloneOpenCodeReview(review: OpenCodeReview): OpenCodeReview {
  return {
    diffs: review.diffs.map(cloneOpenCodeReviewDiff),
    ...(review.sessionId ? { sessionId: review.sessionId } : {}),
    ...(review.timestamp ? { timestamp: review.timestamp } : {}),
    ...(review.workingDirectory ? { workingDirectory: review.workingDirectory } : {})
  }
}

export function getMessageOpenCodeParts(
  message: Pick<Message, 'providerMetadata'> | null | undefined
): OpenCodeMessagePart[] {
  const providerMetadata = message?.providerMetadata
  const metadata =
    providerMetadata && typeof providerMetadata === 'object' && !Array.isArray(providerMetadata)
      ? (providerMetadata as Record<string, any>)
      : undefined
  const easyideaMetadata = getEasyIdeaMetadata(providerMetadata)

  const rawParts = easyideaMetadata?.[OPEN_CODE_PARTS_KEY] ?? metadata?.[OPEN_CODE_PARTS_KEY]
  if (!Array.isArray(rawParts)) {
    return []
  }

  return cloneOpenCodeMessageParts(rawParts as OpenCodeMessagePart[])
}

export function getMessageOpenCodeReview(
  message: Pick<Message, 'providerMetadata'> | null | undefined
): OpenCodeReview | undefined {
  const rawReview = getEasyIdeaMetadata(message?.providerMetadata)?.[OPEN_CODE_REVIEW_KEY]
  if (!rawReview || typeof rawReview !== 'object' || Array.isArray(rawReview)) {
    return undefined
  }

  const review = rawReview as Record<string, unknown>
  const diffs = Array.isArray(review.diffs) ? review.diffs.filter(isOpenCodeReviewDiff) : []
  if (diffs.length === 0) {
    return undefined
  }

  return {
    diffs: diffs.map(cloneOpenCodeReviewDiff),
    ...(typeof review.sessionId === 'string' && review.sessionId ? { sessionId: review.sessionId } : {}),
    ...(typeof review.timestamp === 'number' ? { timestamp: review.timestamp } : {}),
    ...(typeof review.workingDirectory === 'string' && review.workingDirectory
      ? { workingDirectory: review.workingDirectory }
      : {})
  }
}

export function getMessageOpenCodeSessionId(
  message: Pick<Message, 'providerMetadata'> | null | undefined
): string | undefined {
  const providerMetadata = message?.providerMetadata
  const metadata =
    providerMetadata && typeof providerMetadata === 'object' && !Array.isArray(providerMetadata)
      ? (providerMetadata as Record<string, any>)
      : undefined
  const rawSessionId = getEasyIdeaMetadata(providerMetadata)?.[OPEN_CODE_SESSION_ID_KEY] ?? metadata?.openCodeSessionId
  return typeof rawSessionId === 'string' && rawSessionId.trim() ? rawSessionId.trim() : undefined
}

export function mergeMessageOpenCodeParts(
  providerMetadata: Message['providerMetadata'] | undefined,
  parts: OpenCodeMessagePart[]
): Message['providerMetadata'] {
  const metadata =
    providerMetadata && typeof providerMetadata === 'object' && !Array.isArray(providerMetadata)
      ? ({ ...(providerMetadata as Record<string, any>) } as Record<string, any>)
      : {}

  const easyideaMetadata =
    metadata[EASYIDEA_METADATA_KEY] &&
    typeof metadata[EASYIDEA_METADATA_KEY] === 'object' &&
    !Array.isArray(metadata[EASYIDEA_METADATA_KEY])
      ? { ...(metadata[EASYIDEA_METADATA_KEY] as Record<string, any>) }
      : {}

  easyideaMetadata[OPEN_CODE_PARTS_KEY] = cloneOpenCodeMessageParts(parts)
  metadata[EASYIDEA_METADATA_KEY] = easyideaMetadata
  return metadata as Message['providerMetadata']
}

export function mergeMessageOpenCodeSessionId(
  providerMetadata: Message['providerMetadata'] | undefined,
  sessionId: string
): Message['providerMetadata'] {
  const normalizedSessionId = sessionId.trim()
  if (!normalizedSessionId) {
    return providerMetadata
  }

  const metadata =
    providerMetadata && typeof providerMetadata === 'object' && !Array.isArray(providerMetadata)
      ? ({ ...(providerMetadata as Record<string, any>) } as Record<string, any>)
      : {}

  const easyideaMetadata =
    metadata[EASYIDEA_METADATA_KEY] &&
    typeof metadata[EASYIDEA_METADATA_KEY] === 'object' &&
    !Array.isArray(metadata[EASYIDEA_METADATA_KEY])
      ? { ...(metadata[EASYIDEA_METADATA_KEY] as Record<string, any>) }
      : {}

  easyideaMetadata[OPEN_CODE_SESSION_ID_KEY] = normalizedSessionId
  metadata[EASYIDEA_METADATA_KEY] = easyideaMetadata
  return metadata as Message['providerMetadata']
}

export function mergeMessageOpenCodeReview(
  providerMetadata: Message['providerMetadata'] | undefined,
  review: OpenCodeReview
): Message['providerMetadata'] {
  const metadata =
    providerMetadata && typeof providerMetadata === 'object' && !Array.isArray(providerMetadata)
      ? ({ ...(providerMetadata as Record<string, any>) } as Record<string, any>)
      : {}

  const easyideaMetadata =
    metadata[EASYIDEA_METADATA_KEY] &&
    typeof metadata[EASYIDEA_METADATA_KEY] === 'object' &&
    !Array.isArray(metadata[EASYIDEA_METADATA_KEY])
      ? { ...(metadata[EASYIDEA_METADATA_KEY] as Record<string, any>) }
      : {}

  easyideaMetadata[OPEN_CODE_REVIEW_KEY] = cloneOpenCodeReview(review)
  metadata[EASYIDEA_METADATA_KEY] = easyideaMetadata
  return metadata as Message['providerMetadata']
}
