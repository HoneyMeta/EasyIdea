import { describe, expect, it, vi } from 'vitest'

import { LocationConfigRegistry } from '../plugin'

const provider = (id: string) => ({ id, name: id, package: 'aisdk:test', settings: {}, models: [] })

describe('LocationConfigRegistry', () => {
  it('keeps a conversation config when a bootstrap write (ifAbsent) arrives for the same directory', async () => {
    const registry = new LocationConfigRegistry()
    const reload = vi.fn(async () => {})
    registry.subscribe('/projects/alpha', reload)

    const conversation = {
      providers: [provider('p1')],
      mcp: { 'easyidea-domain': { type: 'remote', url: 'http://x' } }
    }
    await registry.put('/projects/alpha', conversation)
    expect(reload).toHaveBeenCalledTimes(1)

    await registry.put('/projects/alpha', { providers: [provider('p1')], mcp: {} }, { ifAbsent: true })
    expect(registry.get('/projects/alpha')).toEqual(conversation)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('stores a bootstrap write for a directory that has no config yet', async () => {
    const registry = new LocationConfigRegistry()
    const bootstrap = { providers: [provider('p1')], mcp: {} }
    await registry.put('/projects/beta', bootstrap, { ifAbsent: true })
    expect(registry.get('/projects/beta')).toEqual(bootstrap)
  })

  it('lets a later conversation write replace the config', async () => {
    const registry = new LocationConfigRegistry()
    await registry.put('/projects/gamma', { providers: [provider('p1')], mcp: {} }, { ifAbsent: true })
    const conversation = {
      providers: [provider('p1')],
      mcp: { 'easyidea-domain': { type: 'remote', url: 'http://x' } }
    }
    await registry.put('/projects/gamma', conversation)
    expect(registry.get('/projects/gamma')).toEqual(conversation)
  })
})
