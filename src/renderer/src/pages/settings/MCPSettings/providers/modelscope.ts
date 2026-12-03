import { loggerService } from '@logger'
import { nanoid } from '@reduxjs/toolkit'
import logo from '@renderer/assets/images/providers/modelscope.png'
import { getMcpServerType, type MCPServer } from '@renderer/types'

import {
  bearer,
  convertAll,
  jsonHeaders,
  type McpSyncSource,
  nothingOffered,
  sorted,
  statusFailure,
  syncFailed,
  type SyncResult
} from './common'

const log = loggerService.withContext('McpSync:modelscope')

const SITE = 'https://www.modelscope.cn'

/** One hosted service in ModelScope's "operational" list. */
interface HostedService {
  id: string
  name?: string
  chinese_name?: string
  description?: string
  operational_urls?: { url: string }[]
  tags?: string[]
  logo_url?: string
}

function toServer(service: HostedService): MCPServer | null {
  const url = service.operational_urls?.[0]?.url
  if (!url) return null
  return {
    id: `@modelscope/${service.id}`,
    name: service.chinese_name || service.name || `ModelScope Server ${nanoid()}`,
    description: service.description || '',
    type: getMcpServerType(url),
    baseUrl: url,
    command: '',
    args: [],
    env: {},
    isActive: true,
    provider: 'ModelScope',
    providerUrl: `${SITE}/mcp/servers/${service.id}`,
    logoUrl: service.logo_url || '',
    tags: service.tags || []
  }
}

async function sync(token: string, known: MCPServer[]): Promise<SyncResult> {
  try {
    const response = await fetch(`${SITE}/api/v1/mcp/services/operational`, {
      method: 'GET',
      headers: jsonHeaders(bearer(token))
    })
    if (!response.ok) return statusFailure(modelscope, response.status)

    const body = await response.json()
    const services: HostedService[] = body.Data?.Result || []
    if (services.length === 0) return nothingOffered()
    return sorted(convertAll(services, toServer, 'McpSync:modelscope'), known)
  } catch (error) {
    log.error('ModelScope sync failed', error as Error)
    return syncFailed(String(error))
  }
}

export const modelscope: McpSyncSource = {
  key: 'modelscope',
  label: 'ModelScope',
  logo,
  logoAlt: 'ModelScope',
  discoverUrl: `${SITE}/mcp?hosted=1&page=1`,
  apiKeyUrl: `${SITE}/my/myaccesstoken`,
  tokenKey: 'modelscope_token',
  sync
}
