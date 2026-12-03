import { loggerService } from '@logger'
import type { RemoteWorkspaceSecretPayload } from '@shared/remoteWorkspace'
import { safeStorage } from 'electron'
import Store from 'electron-store'

const logger = loggerService.withContext('RemoteWorkspaceSecretService')
const SECRET_STORE_KEY = 'remoteWorkspace.secrets'

type SecretRecord = Record<string, string>

class RemoteWorkspaceSecretService {
  private readonly store = new Store()

  private encryptValue(value: string): string {
    if (safeStorage.isEncryptionAvailable()) {
      return safeStorage.encryptString(value).toString('base64')
    }

    logger.warn('safeStorage is not available, persisting remote workspace secret without OS encryption')
    return Buffer.from(value, 'utf8').toString('base64')
  }

  private decryptValue(value: string): string {
    const buffer = Buffer.from(value, 'base64')
    if (safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(buffer)
    }
    return buffer.toString('utf8')
  }

  private readStore(): SecretRecord {
    return (this.store.get(SECRET_STORE_KEY) as SecretRecord | undefined) || {}
  }

  public saveSecret(profileId: string, payload: RemoteWorkspaceSecretPayload): void {
    const nextStore = this.readStore()
    nextStore[profileId] = this.encryptValue(JSON.stringify(payload))
    this.store.set(SECRET_STORE_KEY, nextStore)
  }

  public getSecret(profileId: string): RemoteWorkspaceSecretPayload {
    const encrypted = this.readStore()[profileId]
    if (!encrypted) {
      return {}
    }

    try {
      return (JSON.parse(this.decryptValue(encrypted)) as RemoteWorkspaceSecretPayload) || {}
    } catch (error) {
      logger.error('Failed to decode remote workspace secret', error as Error, { profileId })
      return {}
    }
  }

  public deleteSecret(profileId: string): void {
    const nextStore = this.readStore()
    delete nextStore[profileId]
    this.store.set(SECRET_STORE_KEY, nextStore)
  }
}

export const remoteWorkspaceSecretService = new RemoteWorkspaceSecretService()
