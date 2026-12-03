import { mergeRegistryEntries } from '@renderer/services/McpMarketplaceService'
import { describe, expect, it } from 'vitest'

describe('McpMarketplaceService', () => {
  it('prefers official and newer registry entries when merging duplicates', () => {
    const entries = mergeRegistryEntries([
      {
        id: 'demo/server',
        name: 'demo/server',
        description: 'older unofficial',
        tags: [],
        installable: true,
        official: false,
        publishedAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        installOptions: [],
        searchText: 'demo server'
      },
      {
        id: 'demo/server',
        name: 'demo/server',
        description: 'newer official',
        tags: [],
        installable: true,
        official: true,
        publishedAt: '2026-01-02T00:00:00Z',
        updatedAt: '2026-01-03T00:00:00Z',
        installOptions: [],
        searchText: 'demo server'
      }
    ])

    expect(entries).toHaveLength(1)
    expect(entries[0].description).toBe('newer official')
    expect(entries[0].official).toBe(true)
  })
})
