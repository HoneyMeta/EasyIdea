import path from 'node:path'

import type * as Constants from '@main/constant'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../urlschema/handle-providers', () => ({ handleAddProviderLink: vi.fn() }))
vi.mock('../urlschema/mcp-install', () => ({ handleMcpInstallLink: vi.fn() }))

async function loadWith(portable: boolean) {
  vi.resetModules()
  vi.doMock('@main/constant', async (importOriginal) => ({
    ...(await importOriginal<typeof Constants>()),
    isPortable: portable
  }))
  return import('../ProtocolClient')
}

const fakeApp = () =>
  ({ setAsDefaultProtocolClient: vi.fn(() => true) }) as unknown as Electron.App & {
    setAsDefaultProtocolClient: ReturnType<typeof vi.fn>
  }

describe('registerProtocolClient', () => {
  afterEach(() => {
    vi.doUnmock('@main/constant')
  })

  it('registers easyidea:// for an installed app', async () => {
    const { registerProtocolClient } = await loadWith(false)
    const app = fakeApp()

    registerProtocolClient(app)

    expect(app.setAsDefaultProtocolClient).toHaveBeenCalledWith('easyidea')
  })

  it('running unpackaged, registers only electron started with the app folder', async () => {
    const { registerProtocolClient } = await loadWith(false)
    const app = fakeApp()
    const { argv, defaultApp } = process
    // true when Electron runs the app from source (`electron .`), unset in a packaged app
    Object.defineProperty(process, 'defaultApp', { value: true, configurable: true, writable: true })
    process.argv = [process.execPath, '.']
    try {
      registerProtocolClient(app)
    } finally {
      process.argv = argv
      Object.defineProperty(process, 'defaultApp', { value: defaultApp, configurable: true, writable: true })
    }

    expect(app.setAsDefaultProtocolClient).toHaveBeenCalledTimes(1)
    expect(app.setAsDefaultProtocolClient).toHaveBeenCalledWith('easyidea', process.execPath, [path.resolve('.')])
  })

  it('leaves the handler alone in the portable build, which runs from a temporary folder', async () => {
    const { registerProtocolClient } = await loadWith(true)
    const app = fakeApp()

    registerProtocolClient(app)

    expect(app.setAsDefaultProtocolClient).not.toHaveBeenCalled()
  })
})
