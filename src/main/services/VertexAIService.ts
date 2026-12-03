/**
 * Google service-account auth for the Vertex AI providers. One GoogleAuth client is kept per
 * project + service account, so tokens are reused until they expire.
 */
import { GoogleAuth } from 'google-auth-library'

interface VertexAIAuthParams {
  projectId: string
  serviceAccount?: { privateKey: string; clientEmail: string }
}

const CLOUD_PLATFORM_SCOPE = 'https://www.googleapis.com/auth/cloud-platform'
const PEM_HEADER = '-----BEGIN PRIVATE KEY-----'
const PEM_FOOTER = '-----END PRIVATE KEY-----'

/**
 * Accept the private key as pasted: escaped "\n" from a JSON key file, a complete PEM block, or
 * just the base64 body (with or without other BEGIN/END lines), and return a proper PEM block.
 */
export function toPem(privateKey: string): string {
  if (!privateKey || typeof privateKey !== 'string') throw new Error('Private key must be a non-empty string')

  const unescaped = privateKey.replace(/\\n/g, '\n')
  if (unescaped.includes(PEM_HEADER) && unescaped.includes(PEM_FOOTER)) return unescaped

  const body = unescaped
    .replace(/\s+/g, '')
    .replace(/-----BEGIN[^-]*-----/g, '')
    .replace(/-----END[^-]*-----/g, '')
  if (!body) throw new Error('Private key is empty after formatting')

  const lines = body.match(/.{1,64}/g) ?? [body]
  return [PEM_HEADER, ...lines, PEM_FOOTER].join('\n')
}

/** Headers may come back as a plain object or (newer library versions) a Headers instance. */
function plainStringHeaders(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (typeof Headers !== 'undefined' && raw instanceof Headers) {
    raw.forEach((value, key) => (out[key] = value))
    return out
  }
  for (const [key, value] of Object.entries((raw ?? {}) as Record<string, unknown>)) {
    if (typeof value === 'string') out[key] = value
  }
  return out
}

class VertexAuth {
  private readonly clients = new Map<string, GoogleAuth>()

  private requireAccount(params: VertexAIAuthParams) {
    const account = params.serviceAccount
    if (!account?.privateKey || !account?.clientEmail) throw new Error('Service account credentials are required')
    return { key: `${params.projectId}-${account.clientEmail}`, account }
  }

  private clientFor(key: string, projectId: string, privateKeyPem: string, clientEmail: string): GoogleAuth {
    let client = this.clients.get(key)
    if (!client) {
      client = new GoogleAuth({
        credentials: { private_key: privateKeyPem, client_email: clientEmail },
        projectId,
        scopes: [CLOUD_PLATFORM_SCOPE]
      })
      this.clients.set(key, client)
    }
    return client
  }

  /** Authorization headers for a Vertex AI request. A failed attempt drops the cached client. */
  async getAuthHeaders(params: VertexAIAuthParams): Promise<Record<string, string>> {
    const { key, account } = this.requireAccount(params)

    let client = this.clients.get(key)
    if (!client) {
      let pem: string
      try {
        pem = toPem(account.privateKey)
      } catch (error) {
        throw new Error(`Invalid private key format: ${(error as Error).message}`)
      }
      client = this.clientFor(key, params.projectId, pem, account.clientEmail)
    }

    try {
      return plainStringHeaders(await client.getRequestHeaders())
    } catch (error) {
      this.clients.delete(key)
      throw new Error(`Failed to authenticate with service account: ${(error as Error).message}`)
    }
  }

  /** Bare access token (empty string when Google returns none). */
  async getAccessToken(params: VertexAIAuthParams): Promise<string> {
    const { key, account } = this.requireAccount(params)
    const pem = toPem(account.privateKey)
    const token = await this.clientFor(key, params.projectId, pem, account.clientEmail).getAccessToken()
    return token || ''
  }

  /** Forget one service account's client, or every client of the project. */
  clearAuthCache(projectId: string, clientEmail?: string): void {
    if (clientEmail) {
      this.clients.delete(`${projectId}-${clientEmail}`)
      return
    }
    for (const key of [...this.clients.keys()]) {
      if (key.startsWith(`${projectId}-`)) this.clients.delete(key)
    }
  }
}

const shared = new VertexAuth()

/** `VertexAIService.getInstance()` is how callers reach the shared instance. */
export default { getInstance: (): VertexAuth => shared }
