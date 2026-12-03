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

  it('leaves the handler alone in the portable build, which runs from a temporary folder', async () => {
    const { registerProtocolClient } = await loadWith(true)
    const app = fakeApp()

    registerProtocolClient(app)

    expect(app.setAsDefaultProtocolClient).not.toHaveBeenCalled()
  })
})
