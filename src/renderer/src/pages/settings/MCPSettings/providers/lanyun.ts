import { loggerService } from '@logger'
import logo from '@renderer/assets/images/providers/lanyun.png'
import { getProviderLabel } from '@renderer/i18n/label'
import type { MCPServer } from '@renderer/types'

import {
  bearer,
  convertAll,
  jsonHeaders,
  type McpSyncSource,
  nothingOffered,
  sorted,
  statusFailure,
  syncFailed,
  type SyncResult,
  unauthorized
} from './common'

const log = loggerService.withContext('McpSync:lanyun')

const SITE = 'https://mcp.lanyun.net'

/** One server of the account; `locales` holds the name and description per language code. */
interface LanyunService {
  id: string
  chineseName?: string
  description?: string
  operationalUrls?: { url: string }[]
  tags?: string[]
  logoUrl?: string
  locales?: Record<string, { name?: string; description?: string }>
}

function toServer(service: LanyunService): MCPServer | null {
  const url = service.operationalUrls?.[0]?.url
  if (!url) return null
  const name =
    service.chineseName || service.locales?.zh?.name || service.locales?.en?.name || `LanYun Server ${service.id}`
  return {
    id: `@lanyun/${service.id}`,
    name,
    description: service.description || '',
    type: 'sse',
    baseUrl: url,
    command: '',
    args: [],
    env: {},
    isActive: true,
    provider: getProviderLabel('lanyun'),
    providerUrl: url,
    logoUrl: service.logoUrl || '',
    tags: service.tags ?? (service.chineseName ? [service.chineseName] : [])
  }
}

async function sync(token: string, known: MCPServer[]): Promise<SyncResult> {
  try {
    const response = await fetch(`${SITE}/mcp/manager/selectListByApiKey`, {
      method: 'POST',
      headers: jsonHeaders(bearer(token))
    })
    if (!response.ok) return statusFailure(lanyun, response.status)

    // the service also reports failures inside a 200 answer, through `code`
    const body = await response.json()
    if (body.code === 401) return unauthorized()
    if (body.code === 500) return syncFailed(`Status: ${response.status}`)

    const services: LanyunService[] = body.data || []
    if (services.length === 0) return nothingOffered()
    return sorted(convertAll(services, toServer, 'McpSync:lanyun'), known)
  } catch (error) {
    log.error('Lanyun sync failed', error as Error)
    return syncFailed(String(error))
  }
}

export const lanyun: McpSyncSource = {
  key: 'lanyun',
  label: 'provider.lanyun',
  logo,
  logoAlt: 'Lanyun',
  discoverUrl: SITE,
  apiKeyUrl: `${SITE}/#/manage/apiKey`,
  tokenKey: 'tokenLanyunToken',
  sync
}
