import type { ErrorRequestHandler } from 'express'

import { loggerService } from '../../services/LoggerService'

const log = loggerService.withContext('ApiServerErrorHandler')

/**
 * Last-resort handler for errors a route did not answer itself: a JSON 500. The message and stack are
 * only shown in development builds.
 */
export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  log.error('Unhandled API server error', { error: err })
  if (res.headersSent) {
    // A streamed reply already started; let Express close the connection.
    next(err)
    return
  }
  const detailed = process.env.NODE_ENV === 'development'
  const error = detailed
    ? { message: err.message, type: 'server_error', stack: err.stack }
    : { message: 'Internal server error', type: 'server_error' }
  res.status(500).json({ error })
}
