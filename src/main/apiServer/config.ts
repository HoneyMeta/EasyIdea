/**
 * Settings of the local API server: on/off, address and the access key.
 *
 * They live in the renderer's persisted Redux state (`settings.apiServer`). The key is created on first
 * use and written back with the `settings/setApiServerApiKey` action, so it survives restarts.
 */
import { API_SERVER_DEFAULTS } from '@shared/config/constant'
import type { ApiServerConfig } from '@types'
import { v4 as uuidv4 } from 'uuid'

import { loggerService } from '../services/LoggerService'
import { reduxService } from '../services/ReduxService'

const log = loggerService.withContext('ApiServerConfig')

/** Keys made by earlier versions start with this prefix too; the format is kept for consistency. */
const newAccessKey = () => `cs-sk-${uuidv4()}`

const DEFAULT_ADDRESS = { host: API_SERVER_DEFAULTS.HOST, port: API_SERVER_DEFAULTS.PORT }

class ApiServerSettings {
  private snapshot: ApiServerConfig | null = null

  /** Reads the settings from the store, creating and saving an access key if none exists yet. */
  async refresh(): Promise<ApiServerConfig> {
    this.snapshot = await this.readStored().catch((error: unknown) => {
      // The renderer store is not reachable yet: serve the defaults with a throw-away key.
      log.warn('Using default API server settings; the renderer store could not be read', { error })
      return { enabled: false, ...DEFAULT_ADDRESS, apiKey: newAccessKey() }
    })
    return this.snapshot
  }

  /** The settings read last, reading them on first use. */
  get(): Promise<ApiServerConfig> {
    return this.snapshot ? Promise.resolve(this.snapshot) : this.refresh()
  }

  private async readStored(): Promise<ApiServerConfig> {
    const stored = await reduxService.select<Partial<ApiServerConfig> | undefined>('state.settings?.apiServer')
    let apiKey = stored?.apiKey
    if (!apiKey?.trim()) {
      apiKey = newAccessKey()
      await reduxService.dispatch({ type: 'settings/setApiServerApiKey', payload: apiKey })
    }
    return {
      enabled: stored?.enabled ?? false,
      host: stored?.host ?? DEFAULT_ADDRESS.host,
      port: stored?.port ?? DEFAULT_ADDRESS.port,
      apiKey
    }
  }
}

export const config = new ApiServerSettings()
