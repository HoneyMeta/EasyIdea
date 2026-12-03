import { loggerService } from '@logger'
import axios from 'axios'
import type { ProxyConfig } from 'electron'
import { app, session } from 'electron'
import { socksDispatcher } from 'fetch-socks'
import http from 'http'
import https from 'https'
import * as ipaddr from 'ipaddr.js'
import { getSystemProxy } from 'os-proxy-config'
import { ProxyAgent } from 'proxy-agent'
import { Dispatcher, EnvHttpProxyAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici'

const log = loggerService.withContext('ProxyManager')

// =============================================================================================
// Bypass rules
//
// Rules follow Chromium's proxy bypass list syntax, each optionally prefixed by "scheme://" and
// suffixed by ":port":
//   <local>            localhost and loopback addresses
//   10.0.0.0/8, fe80::/10        CIDR ranges
//   127.0.0.1, [::1], 192.168.*.* IP literals and IP wildcards
//   example.com        that host only
//   *.example.com, .example.com  the domain and every sub-domain
//   *foo.com, x.*.y.com          any other wildcard
// Whatever the rules say, loopback hosts are always reached directly.

type Target = { host: string; bareHost: string; scheme: string; port: string; isIp: boolean }

type CompiledRule = {
  /** Only applies to this scheme (lower case) when set. */
  scheme?: string
  /** Only applies to this port when set; URLs without a port use 80/443. */
  port?: string
  test: (target: Target) => boolean
}

const stripBrackets = (host: string) => host.replace(/^\[|\]$/g, '')

const escapeRegex = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, (char) => `\\${char}`)

function isLoopbackHost(host: string): boolean {
  if (host.toLowerCase() === 'localhost') return true
  const bare = stripBrackets(host)
  return ipaddr.isValid(bare) && ipaddr.parse(bare).range() === 'loopback'
}

/** Domain rules never match IP hosts and vice versa. */
const forHosts = (match: (host: string) => boolean) => (target: Target) =>
  !target.isIp && match(target.host.toLowerCase())
const forIps = (match: (ip: string) => boolean) => (target: Target) => target.isIp && match(target.bareHost)

function compileRule(raw: string): CompiledRule | null {
  let rest = raw.trim()
  if (!rest) return null
  if (rest === '<local>') return { test: (target) => isLoopbackHost(target.host) }

  let onlyScheme: string | undefined
  const schemePrefix = /^([a-zA-Z][a-zA-Z\d+\-.]*):\/\//.exec(rest)
  if (schemePrefix) {
    onlyScheme = schemePrefix[1].toLowerCase()
    rest = rest.slice(schemePrefix[0].length)
  }

  // A CIDR's "/" has to be recognised before ":port" is split off (IPv6 ranges contain colons).
  const asRange = stripBrackets(rest)
  if (rest.includes('/') && ipaddr.isValidCIDR(asRange)) {
    const [network, bits] = ipaddr.parseCIDR(asRange)
    return {
      scheme: onlyScheme,
      test: forIps((ip) => {
        const address = ipaddr.parse(ip)
        return address.kind() === network.kind() && address.match([network, bits] as any)
      })
    }
  }

  let onlyPort: string | undefined
  const withPort = /^(.+?):(\d+)$/.exec(rest)
  // "[v6]:port" splits after the bracket; a bare "[v6" prefix means the colon is part of the address
  if (withPort && (!withPort[1].startsWith('[') || withPort[1].includes(']'))) {
    rest = withPort[1]
    onlyPort = withPort[2]
  }

  const host = stripBrackets(rest)
  if (!host) return null
  const lower = host.toLowerCase()

  if (ipaddr.isValid(host)) {
    return { scheme: onlyScheme, port: onlyPort, test: forIps((ip) => ip === host) }
  }
  if (host.includes('*') && ipaddr.isValid(host.replaceAll('*', '0'))) {
    const pattern = new RegExp(`^${host.replace(/\./g, '\\.').replace(/\*/g, '\\d+')}$`)
    return { scheme: onlyScheme, port: onlyPort, test: forIps((ip) => pattern.test(ip)) }
  }

  const suffix = rest.startsWith('*.') ? lower.slice(2) : rest.startsWith('.') ? lower.slice(1) : undefined
  if (suffix !== undefined) {
    // an empty suffix (rule "*." or ".") matches nothing
    return {
      scheme: onlyScheme,
      port: onlyPort,
      test: forHosts((name) => suffix !== '' && (name === suffix || name.endsWith(`.${suffix}`)))
    }
  }
  if (rest.includes('*')) {
    const pattern = new RegExp(`^${lower.split('*').map(escapeRegex).join('.*')}$`, 'i')
    return { scheme: onlyScheme, port: onlyPort, test: forHosts((name) => pattern.test(name)) }
  }
  return { scheme: onlyScheme, port: onlyPort, test: forHosts((name) => name === lower) }
}

let rawBypassRules: string[] = []
let compiledBypassRules: CompiledRule[] = []

/** Replaces the bypass list; rules that cannot be understood are logged and ignored. */
export function updateByPassRules(rules: string[]): void {
  rawBypassRules = rules
  compiledBypassRules = []
  for (const text of rules) {
    const compiled = compileRule(text)
    if (compiled) compiledBypassRules.push(compiled)
    else log.warn(`Skipping invalid proxy bypass rule: ${text}`)
  }
}

function describeTarget(url: string): Target {
  const parsed = new URL(url)
  const scheme = parsed.protocol.replace(':', '').toLowerCase()
  const defaultPort = scheme === 'http' ? '80' : scheme === 'https' ? '443' : ''
  const bareHost = stripBrackets(parsed.hostname)
  return { host: parsed.hostname, bareHost, scheme, port: parsed.port || defaultPort, isIp: ipaddr.isValid(bareHost) }
}

/**
 * Whether requests to `url` should skip the proxy. Loopback services (the OpenCode engine, the local
 * API server) are always direct: sending them through a system proxy makes local fetches fail.
 */
export function isByPass(url: string): boolean {
  let target: Target
  try {
    target = describeTarget(url)
  } catch (error) {
    if (compiledBypassRules.length > 0) log.error('Failed to check bypass:', error as Error)
    return false
  }
  if (isLoopbackHost(target.host)) return true

  return compiledBypassRules.some(
    (rule) =>
      (!rule.scheme || rule.scheme === target.scheme) && (!rule.port || rule.port === target.port) && rule.test(target)
  )
}

// =============================================================================================
// Routing

/** Sends bypassed origins to the direct dispatcher and everything else to the proxy. */
class BypassAwareDispatcher extends Dispatcher {
  constructor(
    private readonly viaProxy: Dispatcher,
    private readonly direct: Dispatcher
  ) {
    super()
  }

  dispatch(options: Dispatcher.DispatchOptions, handler: Dispatcher.DispatchHandlers) {
    const goDirect = options.origin !== undefined && isByPass(options.origin.toString())
    return (goDirect ? this.direct : this.viaProxy).dispatch(options, handler)
  }

  // Only the proxy side is ours to close; the direct dispatcher is the app-wide original.
  async close() {
    try {
      await this.viaProxy.close()
    } catch (error) {
      log.error('Closing the proxy dispatcher failed:', error as Error)
      this.viaProxy.destroy()
    }
  }

  async destroy() {
    try {
      await this.viaProxy.destroy()
    } catch (error) {
      log.error('Destroying the proxy dispatcher failed:', error as Error)
    }
  }
}

const SOCKS_DISPATCHER_SLOT = Symbol.for('undici.globalDispatcher.1')
const PROXY_ENV_NAMES = ['HTTP_PROXY', 'HTTPS_PROXY', 'grpc_proxy', 'http_proxy', 'https_proxy'] as const
const SYSTEM_PROXY_POLL_MS = 60_000

type HttpMethod = typeof http.get

/**
 * Applies the proxy setting (direct / fixed / system) to every way the main process talks to the
 * network: environment variables (child processes), undici fetch, Node's http/https, axios, and the
 * Electron sessions. In system mode the OS setting is re-read every minute.
 */
export class ProxyManager {
  private active: ProxyConfig = { mode: 'direct' }
  private systemPoll: NodeJS.Timeout | null = null
  private applying = false
  private routing: Dispatcher | null = null
  private nodeAgent: ProxyAgent | null = null

  // What was in place before we touched anything, so "direct" can put it back.
  private readonly pristine = {
    dispatcher: getGlobalDispatcher(),
    socksDispatcher: global[SOCKS_DISPATCHER_SLOT] as Dispatcher,
    httpGet: http.get,
    httpRequest: http.request,
    httpsGet: https.get,
    httpsRequest: https.request,
    axiosAdapter: axios.defaults.adapter
  }

  async configureProxy(next: ProxyConfig) {
    log.info(`configureProxy: ${next?.mode} ${next?.proxyRules} ${next?.proxyBypassRules}`)
    // A change that arrives while one is being applied is dropped, as before.
    if (this.applying) return
    this.applying = true

    try {
      this.stopSystemPoll()
      if (next.mode === 'system') {
        const current = await getSystemProxy()
        if (current) {
          log.info(`current system proxy: ${current.proxyUrl}, bypass rules: ${current.noProxy.join(',')}`)
          next.proxyRules = current.proxyUrl.toLowerCase()
          next.proxyBypassRules = current.noProxy.join(',')
        }
        this.startSystemPoll()
      }

      if (next.proxyBypassRules !== this.active.proxyBypassRules) {
        // both ';' and ',' separate rules
        const rules = (next.proxyBypassRules ?? '')
          .split(/[;,]/)
          .map((entry) => entry.trim())
          .filter(Boolean)
        updateByPassRules(rules)
      }

      this.apply(next)
      this.active = next
    } catch (error) {
      log.error('Failed to config proxy:', error as Error)
      throw error
    } finally {
      this.applying = false
    }
  }

  private startSystemPoll(): void {
    this.stopSystemPoll()
    this.systemPoll = setInterval(async () => {
      const current = await getSystemProxy()
      const url = current?.proxyUrl.toLowerCase()
      const bypass = current?.noProxy.join(',')
      if (url === this.active?.proxyRules && bypass?.toLowerCase() === this.active?.proxyBypassRules?.toLowerCase()) {
        return
      }
      log.info(
        `system proxy changed: ${current?.proxyUrl}, this.active.proxyRules: ${this.active.proxyRules}, this.active.proxyBypassRules: ${this.active.proxyBypassRules}`
      )
      await this.configureProxy({ mode: 'system', proxyRules: url, proxyBypassRules: bypass })
    }, SYSTEM_PROXY_POLL_MS)
  }

  private stopSystemPoll(): void {
    if (!this.systemPoll) return
    clearInterval(this.systemPoll)
    this.systemPoll = null
  }

  private apply(config: ProxyConfig): void {
    const proxyUrl = config.mode === 'direct' ? undefined : config.proxyRules || undefined
    this.applyToEnvironment(config.proxyRules || '')
    this.applyToFetch(proxyUrl)
    void this.applyToSessions(config)
    this.applyToNodeHttp(proxyUrl)
  }

  /** Child processes (MCP servers, CLIs) pick the proxy up from these variables. */
  private applyToEnvironment(url: string): void {
    const env = process.env
    if (!url) {
      for (const name of [...PROXY_ENV_NAMES, 'no_proxy', 'SOCKS_PROXY', 'ALL_PROXY']) delete env[name]
      return
    }
    for (const name of PROXY_ENV_NAMES) env[name] = url
    env.no_proxy = rawBypassRules.join(',')
    const isSocks = url.startsWith('socks')
    if (isSocks) Object.assign(env, { SOCKS_PROXY: url, ALL_PROXY: url })
  }

  /** undici's global dispatcher serves fetch(); SOCKS goes through fetch-socks. axios is switched to fetch. */
  private applyToFetch(proxyUrl: string | undefined): void {
    if (!proxyUrl) {
      setGlobalDispatcher(this.pristine.dispatcher)
      global[SOCKS_DISPATCHER_SLOT] = this.pristine.socksDispatcher
      this.routing?.close()
      this.routing = null
      axios.defaults.adapter = this.pristine.axiosAdapter
      return
    }

    axios.defaults.adapter = 'fetch'
    const target = new URL(proxyUrl)
    if (target.protocol === 'http:' || target.protocol === 'https:') {
      // EnvHttpProxyAgent reads the variables set in applyToEnvironment
      this.routing = new BypassAwareDispatcher(new EnvHttpProxyAgent(), this.pristine.dispatcher)
      setGlobalDispatcher(this.routing)
      return
    }

    const socks = socksDispatcher({
      type: target.protocol === 'socks4:' ? 4 : 5,
      host: target.hostname,
      port: Number.parseInt(target.port),
      userId: target.username || undefined,
      password: target.password || undefined
    })
    this.routing = new BypassAwareDispatcher(socks, this.pristine.socksDispatcher)
    global[SOCKS_DISPATCHER_SLOT] = this.routing
  }

  private async applyToSessions(settings: ProxyConfig): Promise<void> {
    const sessions = [session.defaultSession, session.fromPartition('persist:webview')]
    await Promise.all(sessions.map((target) => target.setProxy(settings)))
    app.setProxy(settings)
  }

  /** Wraps http(s).get/request so they use a ProxyAgent, except for bypassed URLs. */
  private applyToNodeHttp(proxyUrl: string | undefined): void {
    const { httpGet, httpRequest, httpsGet, httpsRequest } = this.pristine
    if (!proxyUrl) {
      Object.assign(http, { get: httpGet, request: httpRequest })
      Object.assign(https, { get: httpsGet, request: httpsRequest })
      try {
        this.nodeAgent?.destroy()
      } catch (error) {
        log.error('Destroying the proxy agent failed:', error as Error)
      }
      this.nodeAgent = null
      return
    }

    const agent = new ProxyAgent() // configured from the environment variables
    this.nodeAgent = agent
    Object.assign(http, { get: this.throughAgent(httpGet, agent), request: this.throughAgent(httpRequest, agent) })
    Object.assign(https, { get: this.throughAgent(httpsGet, agent), request: this.throughAgent(httpsRequest, agent) })
  }

  /**
   * Accepts the same call shapes as http.get/request: (url[, options][, callback]) or (options[, callback]).
   * Calls that name a bypassed URL keep their own agent.
   */
  private throughAgent(original: HttpMethod, sharedAgent: ProxyAgent): HttpMethod {
    const call = original as (...args: any[]) => http.ClientRequest
    return ((...args: any[]) => {
      const url: string | URL | undefined = typeof args[0] === 'string' || args[0] instanceof URL ? args[0] : undefined
      const rest = url === undefined ? args : args.slice(1)
      const callback = typeof rest[0] === 'function' ? rest[0] : rest[1]
      const requestOptions: http.RequestOptions = typeof rest[0] === 'function' ? {} : { ...rest[0] }

      if (url !== undefined && isByPass(url.toString())) {
        return call(url, requestOptions, callback)
      }

      // Keep a caller's choice about self-signed certificates (e.g. WebDAV servers).
      const callerAgent = requestOptions.agent
      if (callerAgent instanceof https.Agent) {
        ;(sharedAgent as unknown as https.Agent).options.rejectUnauthorized = callerAgent.options.rejectUnauthorized
      }
      requestOptions.agent = sharedAgent
      return url !== undefined ? call(url, requestOptions, callback) : call(requestOptions, callback)
    }) as HttpMethod
  }
}

export const proxyManager = new ProxyManager()
