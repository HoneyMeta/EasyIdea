import { afterEach, describe, expect, it, vi } from 'vitest'

const { netFetch } = vi.hoisted(() => ({ netFetch: vi.fn() }))
vi.mock('electron', () => ({ net: { fetch: netFetch }, app: { getPath: () => '/fake', on: vi.fn() } }))

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

import CitationQaServer from '../citation-qa'

async function connect() {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await new CitationQaServer().server.connect(serverSide)
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(clientSide)
  return client
}

const firstText = (result: unknown) => (result as { content: Array<{ text: string }> }).content[0].text

/** Crossref answers only for the DOI as registered (dots and slashes kept); anything else is a 404. */
function crossrefKnows(doi: string, message: Record<string, unknown>) {
  netFetch.mockImplementation(async (url: string) => {
    if (url === `https://api.crossref.org/works/${encodeURIComponent(doi)}`) {
      return new Response(JSON.stringify({ message }), { status: 200 })
    }
    return new Response('{}', { status: 404, statusText: 'Not Found' })
  })
}

afterEach(() => netFetch.mockReset())

describe('citation QA DOI lookup', () => {
  const message = {
    title: ['Sequential PatchCore'],
    author: [{ given: 'Ada', family: 'Lovelace' }],
    issued: { 'date-parts': [[2024]] },
    'container-title': ['WACV'],
    DOI: '10.1109/WACV57701.2024.00020',
    URL: 'https://doi.org/10.1109/wacv57701.2024.00020'
  }

  it.each([
    '10.1109/WACV57701.2024.00020',
    'https://doi.org/10.1109/WACV57701.2024.00020',
    'http://dx.doi.org/10.1109/wacv57701.2024.00020',
    'doi: 10.1109/WACV57701.2024.00020'
  ])('resolves %s through Crossref', async (doi) => {
    crossrefKnows('10.1109/wacv57701.2024.00020', message)
    const client = await connect()
    const result = await client.callTool({ name: 'citation_lookup_doi', arguments: { doi } })
    expect(result.isError).toBeFalsy()
    expect(JSON.parse(firstText(result))).toMatchObject({
      provider: 'crossref',
      title: 'Sequential PatchCore',
      year: 2024,
      doi: '10.1109/WACV57701.2024.00020'
    })
  })

  it('checks a reference bundle against the resolved record', async () => {
    crossrefKnows('10.1109/wacv57701.2024.00020', message)
    const client = await connect()
    const result = await client.callTool({
      name: 'citation_verify_bundle',
      arguments: {
        references: [{ title: 'Sequential PatchCore', doi: '10.1109/WACV57701.2024.00020', year: '2023' }]
      }
    })
    const { findings } = JSON.parse(firstText(result))
    expect(findings[0].issues).toEqual(['year_mismatch'])
  })
})
