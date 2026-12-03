// `pnpm dev`: picks a free port for the renderer dev server (remembered in .cache/ so the dev origin, and
// with it the login state and IndexedDB data kept by Chromium, stays the same between runs), then starts
// `electron-vite dev`. The app talks to the public EasyIdea API unless RENDERER_VITE_API_BASE_URL (or
// EASYIDEA_LOCAL_API_BASE_URL) points it at another server.
//
// The private repository also has server/scripts/dev-stack.cjs, which first starts EasyIdea's own server in
// Docker Compose and points the app at it. That file is not part of the public repository. It must stay .cjs:
// server/package.json says "type": "module", so a .js file there cannot be loaded with require().
const fs = require('fs')
const { spawn } = require('child_process')
const net = require('net')
const path = require('path')

delete process.env.ELECTRON_RUN_AS_NODE

const ROOT_DIR = path.join(__dirname, '..')
const DEV_STACK_PATH = path.join(ROOT_DIR, 'server', 'scripts', 'dev-stack.cjs')
const RENDERER_HOST = process.env.EASYIDEA_RENDERER_HOST || '127.0.0.1'
const DEFAULT_RENDERER_PORT = Number(process.env.EASYIDEA_RENDERER_PORT || '5590')
const MAX_RENDERER_PORT = Number(process.env.EASYIDEA_RENDERER_PORT_MAX || String(DEFAULT_RENDERER_PORT + 30))
const RENDERER_PORT_CACHE_PATH = path.join(ROOT_DIR, '.cache', 'renderer-dev-port.json')
const HAS_EXPLICIT_RENDERER_PORT = Boolean(process.env.EASYIDEA_RENDERER_PORT)
const PREFERRED_PORT_WAIT_MS = Number(process.env.EASYIDEA_RENDERER_PORT_WAIT_MS || 8000)
const PREFERRED_PORT_WAIT_INTERVAL_MS = 250

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function canListen(host, port) {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.unref()

    server.once('error', (error) => {
      resolve({ ok: false, error })
    })

    server.listen({ host, port }, () => {
      const address = server.address()
      server.close(() => resolve({ ok: true, address }))
    })
  })
}

function readCachedPort(cachePath, hasExplicitPort) {
  if (!cachePath || hasExplicitPort || !fs.existsSync(cachePath)) {
    return null
  }

  try {
    const payload = JSON.parse(fs.readFileSync(cachePath, 'utf8'))
    const cachedPort = Number(payload?.port)
    return Number.isInteger(cachedPort) && cachedPort > 0 ? cachedPort : null
  } catch (error) {
    console.warn('[dev] Failed to read port cache', error.message)
    return null
  }
}

function writeCachedPort(cachePath, hasExplicitPort, port) {
  if (!cachePath || hasExplicitPort) {
    return
  }

  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true })
    fs.writeFileSync(cachePath, JSON.stringify({ port }, null, 2))
  } catch (error) {
    console.warn('[dev] Failed to persist port cache', error.message)
  }
}

async function waitForPortToBecomeAvailable(host, port, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const result = await canListen(host, port)
    if (result.ok) {
      return true
    }
    await wait(PREFERRED_PORT_WAIT_INTERVAL_MS)
  }
  return false
}

async function findAvailablePort(host, startPort, maxPort, options = {}) {
  const { cachePath, hasExplicitPort = false, label = 'service' } = options
  const candidatePorts = []
  const seenPorts = new Set()
  const cachedPort = readCachedPort(cachePath, hasExplicitPort)

  const addCandidatePort = (port) => {
    if (!Number.isInteger(port) || port < startPort || port > maxPort || seenPorts.has(port)) {
      return
    }
    candidatePorts.push(port)
    seenPorts.add(port)
  }

  addCandidatePort(cachedPort)
  addCandidatePort(startPort)

  for (let port = startPort; port <= maxPort; port += 1) {
    addCandidatePort(port)
  }

  if (candidatePorts.length > 0) {
    const preferredPort = candidatePorts[0]
    const preferredResult = await canListen(host, preferredPort)
    if (preferredResult.ok) {
      writeCachedPort(cachePath, hasExplicitPort, preferredPort)
      return preferredPort
    }

    if (!hasExplicitPort) {
      console.warn(
        `[dev] Preferred ${label} port ${preferredPort} is busy, waiting up to ${PREFERRED_PORT_WAIT_MS}ms before falling back`
      )
      const released = await waitForPortToBecomeAvailable(host, preferredPort, PREFERRED_PORT_WAIT_MS)
      if (released) {
        writeCachedPort(cachePath, hasExplicitPort, preferredPort)
        return preferredPort
      }
    }
  }

  for (const port of candidatePorts.slice(1)) {
    const result = await canListen(host, port)
    if (result.ok) {
      writeCachedPort(cachePath, hasExplicitPort, port)
      return port
    }
  }

  const fallback = await canListen(host, 0)
  if (fallback.ok && fallback.address && typeof fallback.address === 'object' && fallback.address.port) {
    writeCachedPort(cachePath, hasExplicitPort, fallback.address.port)
    return fallback.address.port
  }

  throw new Error(
    `[dev] No available ${label} port in range ${startPort}-${maxPort} on ${host}, and dynamic port allocation also failed`
  )
}

function getExplicitRendererApiBaseUrl() {
  return process.env.RENDERER_VITE_API_BASE_URL || process.env.EASYIDEA_LOCAL_API_BASE_URL || ''
}

// The private server stack, when this checkout has it (loading it already looks for Docker Compose).
const devStack = fs.existsSync(DEV_STACK_PATH) ? require(DEV_STACK_PATH) : null

async function main() {
  if (devStack) {
    await devStack.start({ findAvailablePort, readCachedPort })
    if (devStack.skipElectron) {
      devStack.printReady()
      return
    }
  }

  const previousRendererPort = readCachedPort(RENDERER_PORT_CACHE_PATH, HAS_EXPLICIT_RENDERER_PORT)
  const rendererPort = await findAvailablePort(RENDERER_HOST, DEFAULT_RENDERER_PORT, MAX_RENDERER_PORT, {
    cachePath: RENDERER_PORT_CACHE_PATH,
    hasExplicitPort: HAS_EXPLICIT_RENDERER_PORT,
    label: 'renderer'
  })
  if (!HAS_EXPLICIT_RENDERER_PORT && previousRendererPort && rendererPort !== previousRendererPort) {
    console.warn(
      `[dev] Renderer port changed from ${previousRendererPort} to ${rendererPort}; Chromium storage in dev is origin-scoped, so login state and IndexedDB project data may appear empty on the new port`
    )
  } else if (rendererPort !== DEFAULT_RENDERER_PORT) {
    console.warn(`[dev] Renderer port ${DEFAULT_RENDERER_PORT} is unavailable, using ${rendererPort} instead`)
  }
  if (!HAS_EXPLICIT_RENDERER_PORT) {
    console.log(`[dev] Renderer port cache file: ${RENDERER_PORT_CACHE_PATH}`)
  }
  console.log(`[dev] Renderer dev server will use ${RENDERER_HOST}:${rendererPort}`)

  const childEnv = {
    ...process.env,
    EASYIDEA_RENDERER_HOST: RENDERER_HOST,
    EASYIDEA_RENDERER_PORT: String(rendererPort)
  }
  const explicitRendererApiBaseUrl = getExplicitRendererApiBaseUrl()
  const localApiEnv = devStack ? devStack.childEnv(explicitRendererApiBaseUrl) : null

  if (localApiEnv) {
    Object.assign(childEnv, localApiEnv)
  } else if (explicitRendererApiBaseUrl) {
    childEnv.RENDERER_VITE_API_BASE_URL = explicitRendererApiBaseUrl
  } else {
    console.log('[dev] Local API is unavailable; renderer will use the default EasyIdea API base URL')
  }

  if (childEnv.RENDERER_VITE_API_BASE_URL) {
    console.log(`[dev] Renderer API base URL: ${childEnv.RENDERER_VITE_API_BASE_URL}`)
  }

  const child = spawn('dotenv', ['electron-vite', 'dev'], {
    stdio: 'inherit',
    shell: true,
    env: childEnv
  })

  let cleaned = false
  let shutdownRequested = false
  let childClosed = false
  let childExitCode = 0

  const cleanup = async () => {
    if (cleaned) {
      return
    }

    cleaned = true
    if (devStack) await devStack.stop()
  }

  const waitForChildClose = () =>
    new Promise((resolve) => {
      if (childClosed) {
        resolve()
        return
      }

      child.once('close', () => resolve())
    })

  const requestChildShutdown = async (signalName, exitCode) => {
    if (shutdownRequested) {
      return
    }

    shutdownRequested = true
    console.log(`[dev] Received ${signalName}, waiting for Electron dev process to exit gracefully`)

    if (!child.killed && !childClosed) {
      try {
        child.kill('SIGINT')
      } catch (error) {
        console.warn('[dev] Failed to signal Electron dev process', error.message)
      }
    }

    await Promise.race([waitForChildClose(), wait(5000)])
    await cleanup()
    process.exit(typeof exitCode === 'number' ? exitCode : childExitCode || 0)
  }

  child.on('close', async (code) => {
    childClosed = true
    childExitCode = code || 0
    await cleanup()
    process.exit(shutdownRequested ? childExitCode || 0 : childExitCode)
  })

  process.on('SIGINT', async () => {
    await requestChildShutdown('SIGINT', 130)
  })

  process.on('SIGTERM', async () => {
    await requestChildShutdown('SIGTERM', 143)
  })
}

main().catch((error) => {
  if (devStack) devStack.printStartupHelp(error)
  console.error('[dev] Startup failed', error)
  process.exit(1)
})
