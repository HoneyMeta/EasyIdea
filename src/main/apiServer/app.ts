/**
 * Request handling of the local API server.
 *
 * Public:  GET /health, GET /
 * Keyed (x-api-key or Bearer, see middleware/auth):
 *   ALL  /v1/mcps/:server_id/mcp              the user's MCP servers over Streamable HTTP (project chat)
 *   ALL  /v1/easyidea-domain/mcp              EasyIdea's domain tools (project chat)
 *   ALL  /v1/researchclaw-remote-notify/mcp   ResearchClaw's remote-notification tools
 *   POST /v1/chat/completions                 the ResearchClaw bridge model for the OpenClaw gateway
 */
import { loggerService } from '@main/services/LoggerService'
import cors from 'cors'
import type { Express, RequestHandler } from 'express'
import express from 'express'
import { v4 as uuidv4 } from 'uuid'

import { authMiddleware } from './middleware/auth'
import { errorHandler } from './middleware/error'
import { builtinMcpRoutes } from './routes/builtinMcp'
import { chatRoutes } from './routes/chat'
import { mcpRoutes } from './routes/mcp'

const log = loggerService.withContext('ApiServer')

const SERVICE = { name: 'EasyIdea API', version: '1.0.0' }

/** Browsers may call the server from any origin; non-browser clients (OpenCode, OpenClaw) ignore this. */
const CORS_POLICY: cors.CorsOptions = {
  origin: '*',
  allowedHeaders: ['Content-Type', 'Authorization'],
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']
}

/** One info line per finished request: method, path, status and how long it took. */
const logCompletedRequests: RequestHandler = (req, res, next) => {
  const startedAt = Date.now()
  res.once('finish', () =>
    log.info('API request completed', {
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs: Date.now() - startedAt
    })
  )
  next()
}

const tagWithRequestId: RequestHandler = (_req, res, next) => {
  res.set('X-Request-ID', uuidv4())
  next()
}

const reportHealth: RequestHandler = (_req, res) => {
  const version = process.env.npm_package_version || SERVICE.version
  res.json({ status: 'ok', timestamp: new Date().toISOString(), version })
}

const describeService: RequestHandler = (_req, res) => {
  res.json({ ...SERVICE, endpoints: { health: 'GET /health' } })
}

export function createApiApp(): Express {
  const api = express()
  api.use(express.json({ limit: '50mb' }), logCompletedRequests, tagWithRequestId, cors(CORS_POLICY))
  api.get('/health', reportHealth)
  api.get('/', describeService)

  const keyed = express.Router()
  keyed.use(authMiddleware)
  keyed.use('/chat', chatRoutes)
  keyed.use('/easyidea-domain', builtinMcpRoutes.easyIdeaDomain)
  keyed.use('/mcps', mcpRoutes)
  keyed.use('/researchclaw-remote-notify', builtinMcpRoutes.researchClawRemoteNotify)
  api.use('/v1', keyed)

  api.use(errorHandler)
  return api
}
