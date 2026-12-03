import { loggerService } from '@logger'
import { nanoid } from '@reduxjs/toolkit'
import logo from '@renderer/assets/images/providers/bailian.png'
import type { MCPServer } from '@renderer/types'

import {
  bearer,
  convertAll,
  dropToken,
  jsonHeaders,
  type McpSyncSource,
  sorted,
  syncFailed,
  type SyncResult,
  unauthorized
} from './common'

const log = loggerService.withContext('McpSync:bailian')

/** One entry of DashScope's "my MCP services" list. */
interface DashScopeService {
  id: string
  name?: string
  description?: string
  operationalUrl?: string
  type?: 'sse' | 'streamableHttp'
  active?: boolean
  provider?: string
  providerUrl?: string
  logoUrl?: string
  tags?: string[]
}

interface DashScopePage {
  success: boolean
  message?: string
  total?: number
  data?: DashScopeService[]
}

const API = 'https://dashscope.aliyuncs.com/api/v1/mcps/user/list'
const PAGE = 20

/** Thrown from inside the paging loop so the caller can answer with the matching result. */
class PageError extends Error {
  constructor(readonly result: () => SyncResult) {
    super('page failed')
  }
}

async function readAllPages(token: string): Promise<DashScopeService[]> {
  const services: DashScopeService[] = []
  for (let page = 1; ; page++) {
    const response = await fetch(`${API}?pageNo=${page}&pageSize=${PAGE}`, {
      method: 'GET',
      headers: jsonHeaders(bearer(token))
    })
    if (response.status === 401 || response.status === 403) {
      throw new PageError(() => {
        dropToken(bailian)
        return unauthorized()
      })
    }
    if (!response.ok) throw new PageError(() => syncFailed(`Status: ${response.status}`))

    const body: DashScopePage = await response.json()
    if (!body.success) throw new Error(body.message || 'Fetch failed')

    const items = body.data ?? []
    services.push(...items)
    // stop on an empty page or once every page the total announces has been read
    if (items.length === 0 || page * PAGE >= (body.total ?? 0)) return services
  }
}

const toServer =
  (token: string) =>
  (service: DashScopeService): MCPServer | null =>
    service.operationalUrl
      ? {
          id: `@bailian/${service.id}`,
          name: service.name || `Bailian Server ${nanoid()}`,
          description: service.description || '',
          type: service.type,
          baseUrl: service.operationalUrl,
          command: '',
          args: [],
          env: {},
          isActive: service.active as boolean,
          provider: service.provider,
          providerUrl: service.providerUrl,
          logoUrl: service.logoUrl || '',
          tags: service.tags || [],
          headers: bearer(token)
        }
      : null

async function sync(token: string, known: MCPServer[]): Promise<SyncResult> {
  try {
    const services = await readAllPages(token)
    return sorted(convertAll(services, toServer(token), 'McpSync:bailian'), known)
  } catch (error) {
    if (error instanceof PageError) return error.result()
    log.error('Bailian sync failed', error as Error)
    return syncFailed(String(error))
  }
}

export const bailian: McpSyncSource = {
  key: 'bailian',
  label: 'provider.dashscope',
  logo,
  logoAlt: 'Bailian',
  discoverUrl: 'https://bailian.console.aliyun.com/?tab=mcp#/mcp-market',
  apiKeyUrl: 'https://bailian.console.aliyun.com/?tab=app#/api-key',
  tokenKey: 'bailian_token',
  sync
}
