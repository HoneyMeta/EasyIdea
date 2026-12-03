/**
 * GitHub Copilot as a model provider: GitHub device-flow login, the stored GitHub token
 * (encrypted with safeStorage) and exchanging it for a short-lived Copilot API token.
 */
import { loggerService } from '@logger'
import { app, net, safeStorage } from 'electron'
import fs from 'fs'
import path from 'path'

import { getConfigDir } from '../utils/file'

const log = loggerService.withContext('CopilotService')

/** OAuth app id of the Copilot editor plugins, which the device flow is registered under. */
const COPILOT_OAUTH_CLIENT_ID = 'Iv1.b507a08c87ecfe98'

const ENDPOINT = {
  user: 'https://api.github.com/user',
  deviceCode: 'https://github.com/login/device/code',
  accessToken: 'https://github.com/login/oauth/access_token',
  copilotToken: 'https://api.github.com/copilot_internal/v2/token'
}

const JSON_MIME = 'application/json'
const VSCODE_AGENT = 'Visual Studio Code (desktop)'

type Invoke = Electron.IpcMainInvokeEvent
type HeaderMap = Record<string, string>

/** Copilot only answers clients that look like a supported editor. */
const EDITOR_HEADERS: HeaderMap = {
  accept: JSON_MIME,
  'editor-version': 'Neovim/0.6.1',
  'editor-plugin-version': 'copilot.vim/1.16.0',
  'content-type': JSON_MIME,
  'user-agent': VSCODE_AGENT,
  'accept-encoding': 'gzip,deflate,br'
}

/** Device-flow polling: up to 8 tries, starting at 1 s and doubling after errors, at most 16 s apart. */
const POLL = { tries: 8, firstDelayMs: 1000, longestDelayMs: 16000 }

const TOKEN_FILE = '.copilot_token'

/** Errors reach the renderer as their message only; the cause stays in the main-process log. */
const failure = (message: string, cause?: unknown) => new Error(message, { cause })

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** JSON from a GitHub endpoint; any non-2xx answer is an error. */
async function fetchJson<T>(url: string, init: RequestInit): Promise<T> {
  const response = await net.fetch(url, init)
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`)
  return (await response.json()) as T
}

/** Installs from before the config folder existed keep the token in userData. */
function tokenFileLocation(): string {
  const legacy = path.join(app.getPath('userData'), TOKEN_FILE)
  return fs.existsSync(legacy) ? legacy : path.join(getConfigDir(), TOKEN_FILE)
}

class CopilotAuth {
  private readonly tokenFile = tokenFileLocation()
  /** Request headers; a caller-supplied set replaces them for this and later requests. */
  private headers: HeaderMap = { ...EDITOR_HEADERS }

  private useHeaders(custom?: HeaderMap) {
    if (custom && Object.keys(custom).length > 0) this.headers = { ...custom }
  }

  private jsonPost(body: object): RequestInit {
    return {
      method: 'POST',
      headers: { ...this.headers, 'Content-Type': JSON_MIME },
      body: JSON.stringify(body)
    }
  }

  /** Who the GitHub token belongs to. */
  getUser = async (_: Invoke, token: string): Promise<{ login: string; avatar: string }> => {
    try {
      const user = await fetchJson<{ login: string; avatar_url: string }>(ENDPOINT.user, {
        method: 'GET',
        headers: {
          Connection: 'keep-alive',
          'user-agent': VSCODE_AGENT,
          'Sec-Fetch-Site': 'none',
          'Sec-Fetch-Mode': 'no-cors',
          'Sec-Fetch-Dest': 'empty',
          accept: JSON_MIME,
          authorization: `token ${token}`
        }
      })
      return { login: user.login, avatar: user.avatar_url }
    } catch (error) {
      log.error('Failed to get user information:', error as Error)
      throw failure('无法获取GitHub用户信息', error)
    }
  }

  /** Start the device flow: the code the user types at the verification URL. */
  getAuthMessage = async (_: Invoke, headers?: HeaderMap) => {
    try {
      this.useHeaders(headers)
      return await fetchJson<{ device_code: string; user_code: string; verification_uri: string }>(
        ENDPOINT.deviceCode,
        this.jsonPost({ client_id: COPILOT_OAUTH_CLIENT_ID, scope: 'read:user' })
      )
    } catch (error) {
      log.error('Failed to get auth message:', error as Error)
      throw failure('无法获取GitHub授权信息', error)
    }
  }

  /** Poll until the user has approved the device code; resolves with the GitHub access token. */
  getCopilotToken = async (_: Invoke, deviceCode: string, headers?: HeaderMap): Promise<{ access_token: string }> => {
    this.useHeaders(headers)
    const request = this.jsonPost({
      client_id: COPILOT_OAUTH_CLIENT_ID,
      device_code: deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
    })

    let wait = POLL.firstDelayMs
    for (let attempt = 1; attempt <= POLL.tries; attempt++) {
      await sleep(wait)
      try {
        // "authorization_pending" answers have no token yet; keep polling at the same pace.
        const { access_token } = await fetchJson<{ access_token?: string }>(ENDPOINT.accessToken, request)
        if (access_token) return { access_token }
      } catch (error) {
        wait = Math.min(wait * 2, POLL.longestDelayMs)
        if (attempt === POLL.tries) log.error(`Token polling failed after ${POLL.tries} attempts:`, error as Error)
      }
    }
    throw failure('获取访问令牌超时，请重试')
  }

  saveCopilotToken = async (_: Invoke, token: string): Promise<void> => {
    try {
      const sealed = safeStorage.encryptString(token)
      await fs.promises.mkdir(path.dirname(this.tokenFile), { recursive: true })
      await fs.promises.writeFile(this.tokenFile, sealed)
    } catch (error) {
      log.error('Failed to save token:', error as Error)
      throw failure('无法保存访问令牌', error)
    }
  }

  /** Exchange the stored GitHub token for a Copilot API token. */
  getToken = async (_: Invoke, headers?: HeaderMap): Promise<{ token: string }> => {
    try {
      this.useHeaders(headers)
      const githubToken = safeStorage.decryptString(Buffer.from(await fs.promises.readFile(this.tokenFile)))
      return await fetchJson<{ token: string }>(ENDPOINT.copilotToken, {
        method: 'GET',
        headers: { ...this.headers, authorization: `token ${githubToken}` }
      })
    } catch (error) {
      log.error('Failed to get Copilot token:', error as Error)
      throw failure('无法获取Copilot令牌，请重新授权', error)
    }
  }

  /** Forget the stored token; there being none is fine. */
  logout = async (): Promise<void> => {
    try {
      await fs.promises.unlink(this.tokenFile)
      log.debug('Successfully logged out from Copilot')
    } catch {
      log.debug('Token file not found, nothing to delete')
    }
  }
}

export default new CopilotAuth()
