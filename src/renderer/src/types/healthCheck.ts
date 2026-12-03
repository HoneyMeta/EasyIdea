/** Results of the provider "check connection" runs, one per API key. */
import type { Model } from '@types'

import type { SerializedError } from './error'

export enum HealthStatus {
  SUCCESS = 'success',
  FAILED = 'failed',
  NOT_CHECKED = 'not_checked'
}

/** Outcome of checking one key against a model. */
export interface ApiKeyConnectivity {
  status: HealthStatus
  checking?: boolean
  error?: SerializedError
  model?: Model
  /** Round trip in milliseconds. */
  latency?: number
}

export type ApiKeyWithStatus = ApiKeyConnectivity & { key: string }
