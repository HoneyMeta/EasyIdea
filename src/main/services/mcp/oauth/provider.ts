import path from 'node:path'

import { loggerService } from '@logger'
import { getConfigDir } from '@main/utils/file'
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth'
import type * as auth from '@modelcontextprotocol/sdk/shared/auth'
import open from 'open'
import { sanitizeUrl } from 'strict-url-sanitise'

import { JsonFileStorage } from './storage'

const log = loggerService.withContext('MCP:OAuth')

export interface OAuthSettings {
  /** Port and path of the local redirect target registered with the authorization server. */
  callbackPort: number
  callbackPath: string
  /** Defaults to ~/.easyidea/config/mcp/oauth. */
  configDir: string
  clientName: string
  clientUri: string
}

const defaults = (): OAuthSettings => ({
  callbackPort: 12346,
  callbackPath: '/oauth/callback',
  configDir: path.join(getConfigDir(), 'mcp', 'oauth'),
  clientName: 'EasyIdea',
  clientUri: 'https://github.com/EasyIdea'
})

type InvalidationScope = 'all' | 'client' | 'tokens' | 'verifier'

/**
 * Everything the MCP SDK needs for OAuth on a desktop: the registration we present (a public client that
 * redirects to a port on 127.0.0.1), the credentials saved from earlier sign-ins, the PKCE verifier, and the
 * system browser for the sign-in page. `serverUrlHash` (md5 of the server URL) names the credential file.
 */
export class DesktopOAuthProvider implements OAuthClientProvider {
  readonly config: OAuthSettings
  private readonly store: JsonFileStorage

  constructor(serverUrlHash: string, overrides: Partial<OAuthSettings> = {}) {
    this.config = { ...defaults(), ...overrides }
    this.store = new JsonFileStorage(serverUrlHash, this.config.configDir)
  }

  /** The local address the browser is sent back to (see OAuthRedirectListener). */
  get redirectUrl(): string {
    const { callbackPort, callbackPath } = this.config
    return `http://127.0.0.1:${callbackPort}${callbackPath}`
  }

  get clientMetadata(): auth.OAuthClientMetadata {
    const { clientName, clientUri } = this.config
    return {
      client_name: clientName,
      client_uri: clientUri,
      redirect_uris: [this.redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      // A desktop app cannot keep a secret.
      token_endpoint_auth_method: 'none'
    }
  }

  clientInformation() {
    return this.store.read('clientInfo')
  }

  saveClientInformation(info: auth.OAuthClientInformationMixed | undefined) {
    return this.store.write({ clientInfo: info })
  }

  tokens() {
    return this.store.read('tokens')
  }

  saveTokens(tokens: auth.OAuthTokens | undefined) {
    return this.store.write({ tokens })
  }

  async codeVerifier(): Promise<string> {
    const verifier = await this.store.read('codeVerifier')
    if (!verifier) throw new Error('No code verifier saved for session')
    return verifier
  }

  saveCodeVerifier(codeVerifier: string) {
    return this.store.write({ codeVerifier })
  }

  async redirectToAuthorization(url: URL): Promise<void> {
    try {
      await open(sanitizeUrl(url.href))
    } catch (error) {
      log.error('The sign-in page could not be opened in the browser')
      throw error
    }
  }

  /** Called by the SDK when the server rejects what we hold (expired refresh token, unknown client, ...). */
  async invalidateCredentials(scope: InvalidationScope): Promise<void> {
    const reset: Record<InvalidationScope, () => Promise<void>> = {
      all: () => this.store.clear(),
      // The registration survives, so the user only has to sign in again.
      tokens: () => this.store.write({ tokens: undefined }),
      client: () => this.store.write({ clientInfo: undefined }),
      verifier: () => this.store.write({ codeVerifier: '' })
    }
    if (!Object.keys(reset).includes(scope)) {
      log.warn(`Ignoring unknown credential scope "${scope}"`)
      return
    }
    await reset[scope]()
    log.info(`Dropped stored OAuth credentials (${scope})`)
  }
}
