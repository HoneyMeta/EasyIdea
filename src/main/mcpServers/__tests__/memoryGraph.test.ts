import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The graph is written to a real temporary file.
vi.unmock('node:fs')
vi.unmock('node:path')
vi.unmock('node:os')
vi.mock('@main/utils/file', () => ({ getConfigDir: () => '/not-used' }))

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

import MemoryServer from '../memory'

let dir: string
let file: string
let client: Client

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }> }
  const text = result.content[0].text
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ei-memory-'))
  file = path.join(dir, 'graph.json')
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await new MemoryServer(file).server.connect(serverSide)
  client = new Client({ name: 'test', version: '1' })
  await client.connect(clientSide)
})

afterEach(async () => {
  await client.close()
  await fs.rm(dir, { recursive: true, force: true })
})

describe('memory server', () => {
  it('lists the nine graph tools', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'add_observations',
        'create_entities',
        'create_relations',
        'delete_entities',
        'delete_observations',
        'delete_relations',
        'open_nodes',
        'read_graph',
        'search_nodes'
      ].sort()
    )
  })

  it('creates entities once and relations only between known entities', async () => {
    const created = await call('create_entities', {
      entities: [
        { name: 'Ada', entityType: 'person', observations: ['wrote notes'] },
        { name: 'Engine', entityType: 'machine' }
      ]
    })
    expect(created.map((e: { name: string }) => e.name)).toEqual(['Ada', 'Engine'])
    expect(await call('create_entities', { entities: [{ name: 'Ada', entityType: 'person' }] })).toEqual([])

    const relations = await call('create_relations', {
      relations: [
        { from: 'Ada', to: 'Engine', relationType: 'described' },
        { from: 'Ada', to: 'Ghost', relationType: 'knows' }
      ]
    })
    expect(relations).toEqual([{ from: 'Ada', to: 'Engine', relationType: 'described' }])

    const onDisk = JSON.parse(await fs.readFile(file, 'utf-8'))
    expect(onDisk.entities[1]).toEqual({ name: 'Engine', entityType: 'machine', observations: [] })
    expect(onDisk.relations).toHaveLength(1)
  })

  it('adds only new observations and rejects unknown entities', async () => {
    await call('create_entities', { entities: [{ name: 'Ada', entityType: 'person', observations: ['a'] }] })
    expect(await call('add_observations', { observations: [{ entityName: 'Ada', contents: ['a', 'b'] }] })).toEqual([
      { entityName: 'Ada', addedObservations: ['b'] }
    ])
    await expect(
      call('add_observations', { observations: [{ entityName: 'Nobody', contents: ['x'] }] })
    ).rejects.toThrow('Entity with name Nobody not found')
  })

  it('searches and opens nodes with the relations between them', async () => {
    await call('create_entities', {
      entities: [
        { name: 'Ada', entityType: 'person', observations: ['Mathematician'] },
        { name: 'Babbage', entityType: 'person' },
        { name: 'Engine', entityType: 'machine' }
      ]
    })
    await call('create_relations', {
      relations: [
        { from: 'Ada', to: 'Babbage', relationType: 'worked with' },
        { from: 'Babbage', to: 'Engine', relationType: 'designed' }
      ]
    })

    const found = await call('search_nodes', { query: 'PERSON' })
    expect(found.entities.map((e: { name: string }) => e.name)).toEqual(['Ada', 'Babbage'])
    expect(found.relations).toEqual([{ from: 'Ada', to: 'Babbage', relationType: 'worked with' }])

    const opened = await call('open_nodes', { names: ['Babbage', 'Engine'] })
    expect(opened.relations).toEqual([{ from: 'Babbage', to: 'Engine', relationType: 'designed' }])
    expect((await call('search_nodes', { query: 'mathem' })).entities).toHaveLength(1)
  })

  it('deleting an entity takes its relations along', async () => {
    await call('create_entities', {
      entities: [
        { name: 'A', entityType: 't', observations: ['x', 'y'] },
        { name: 'B', entityType: 't' }
      ]
    })
    await call('create_relations', { relations: [{ from: 'A', to: 'B', relationType: 'r' }] })

    expect(await call('delete_observations', { deletions: [{ entityName: 'A', observations: ['x'] }] })).toBe(
      'Observations deleted successfully'
    )
    expect(await call('delete_entities', { entityNames: ['B'] })).toBe('Entities deleted successfully')

    expect(await call('read_graph')).toEqual({
      entities: [{ name: 'A', entityType: 't', observations: ['y'] }],
      relations: []
    })
  })

  it('validates required arguments', async () => {
    await expect(call('search_nodes', { query: 3 })).rejects.toThrow("'query' string is required")
    await expect(call('open_nodes', {})).rejects.toThrow("'names' array is required")
    await expect(call('no_such_tool', {})).rejects.toThrow('Unknown tool: no_such_tool')
  })

  it('starts over with an empty graph when the file is damaged', async () => {
    await fs.writeFile(file, '{ not json')
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    await new MemoryServer(file).server.connect(serverSide)
    const fresh = new Client({ name: 'test', version: '1' })
    await fresh.connect(clientSide)

    const result = (await fresh.callTool({ name: 'read_graph', arguments: {} })) as { content: Array<{ text: string }> }
    expect(JSON.parse(result.content[0].text)).toEqual({ entities: [], relations: [] })
    await fresh.close()
  })
})
