import path from 'node:path'

import type * as Constants from '@main/constant'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ portable: false }))

vi.mock('../urlschema/handle-providers', () => ({ handleAddProviderLink: vi.fn() }))
vi.mock('../urlschema/mcp-install', () => ({ handleMcpInstallLink: vi.fn() }))
vi.mock('@main/constant', async (importOriginal) => ({
  ...(await importOriginal<typeof Constants>()),
  get isPortable() {
    return h.portable
  }
}))

import { registerProtocolClient } from '../ProtocolClient'

const fakeApp = () =>
  ({ setAsDefaultProtocolClient: vi.fn(() => true) }) as unknown as Electron.App & {
    setAsDefaultProtocolClient: ReturnType<typeof vi.fn>
  }

describe('registerProtocolClient', () => {
  beforeEach(() => {
    h.portable = false
  })

  it('registers easyidea:// for an installed app', () => {
    const app = fakeApp()

    registerProtocolClient(app)

    expect(app.setAsDefaultProtocolClient).toHaveBeenCalledWith('easyidea')
  })

  it('running unpackaged, registers only electron started with the app folder', () => {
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

  it('leaves the handler alone in the portable build, which runs from a temporary folder', () => {
    h.portable = true
    const app = fakeApp()

    registerProtocolClient(app)

    expect(app.setAsDefaultProtocolClient).not.toHaveBeenCalled()
  })
})
