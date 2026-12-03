import { describe, expect, it, vi } from 'vitest'

import {
  channelOfVersion,
  checkFeeds,
  feedUrlsFor,
  findSegment,
  manifestUrl,
  recordRelease,
  type Release,
  type ReleaseLine,
  type Segment,
  serializeManifest,
  stripTagRef,
  versionOfTag
} from '../upgradeConfig'

const R2 = 'https://releases.example.com'
const GH = 'https://github.com/acme/app/releases/download/{{tag}}'

const segments: Segment[] = [
  {
    id: 'legacy-v1',
    type: 'legacy',
    match: { range: '>=1.0.0 <2.0.0' },
    minCompatibleVersion: '1.0.0',
    description: 'v1'
  },
  {
    id: 'gateway-v2',
    type: 'breaking',
    match: { exact: ['2.0.0'] },
    lockedVersion: '2.0.0',
    minCompatibleVersion: '1.7.0',
    description: 'gateway',
    channelTemplates: { latest: { feedTemplates: { github: R2, gitcode: R2 } } }
  },
  {
    id: 'current-v2',
    type: 'latest',
    match: { range: '>=2.0.0 <3.0.0', excludeExact: ['2.0.0'] },
    minCompatibleVersion: '1.7.0',
    description: 'current',
    channelTemplates: {
      latest: { feedTemplates: { github: R2, gitcode: `${R2}/cn` } },
      beta: { feedTemplates: { github: GH, gitcode: 'https://ignored.example.com' } }
    }
  }
]

const release = (tag: string): Release => {
  const version = versionOfTag(tag)
  return { tag: stripTagRef(tag), version, channel: channelOfVersion(version)! }
}

describe('versions, channels and segments', () => {
  it('normalizes tags and rejects non-versions', () => {
    expect(versionOfTag('v2.1.0')).toBe('2.1.0')
    expect(versionOfTag(' =v2.1.0-beta.1 ')).toBe('2.1.0-beta.1')
    expect(() => versionOfTag('nightly')).toThrow('not a valid semantic version')
    expect(stripTagRef('refs/tags/v2.1.0')).toBe('v2.1.0')
    expect(stripTagRef('v2.1.0')).toBe('v2.1.0')
  })

  it('maps versions to channels', () => {
    expect(channelOfVersion('2.1.0')).toBe('latest')
    expect(channelOfVersion('2.1.0-BETA.2')).toBe('beta')
    expect(channelOfVersion('2.1.0-rc.1')).toBe('rc')
    expect(channelOfVersion('2.1.0-alpha.1')).toBeNull()
  })

  it('picks the first matching segment: exact beats exclude beats range', () => {
    expect(findSegment(segments, '1.7.3')?.id).toBe('legacy-v1')
    expect(findSegment(segments, '2.0.0')?.id).toBe('gateway-v2')
    expect(findSegment(segments, '2.0.5')?.id).toBe('current-v2')
    // Prereleases count as inside a range: 2.0.0-rc.1 sorts before 2.0.0.
    expect(findSegment(segments, '2.0.0-rc.1')?.id).toBe('legacy-v1')
    expect(findSegment(segments, '3.0.0')).toBeUndefined()
  })
})

describe('feedUrlsFor', () => {
  it('fills the channel templates per mirror', () => {
    expect(feedUrlsFor(segments[2], release('v2.0.5'))).toEqual({ github: R2, gitcode: `${R2}/cn` })
  })

  it('reuses the github template for gitcode on prerelease channels', () => {
    const url = 'https://github.com/acme/app/releases/download/v2.1.0-beta.1'
    expect(feedUrlsFor(segments[2], release('v2.1.0-beta.1'))).toEqual({ github: url, gitcode: url })
  })

  it('falls back to the GitHub releases template', () => {
    const url = 'https://github.com/HoneyMeta/honeymeta-clf/releases/download/v1.7.3'
    expect(feedUrlsFor(segments[0], release('v1.7.3'))).toEqual({ github: url, gitcode: url })
  })

  it('names the channel manifest', () => {
    expect(manifestUrl(`${R2}//`, 'latest')).toBe(`${R2}/latest.yml`)
    expect(manifestUrl(R2, 'beta')).toBe(`${R2}/beta.yml`)
  })
})

describe('recordRelease', () => {
  const feeds = { github: R2, gitcode: R2 }
  const line = (segmentId: string, version: string): ReleaseLine => ({
    metadata: { segmentId, segmentType: 'latest' },
    minCompatibleVersion: '0.0.0',
    description: 'old text',
    channels: { latest: { version, feedUrls: feeds }, rc: null, beta: null }
  })
  const versions = { '2.0.19': line('current-v2', '2.0.19'), '1.6.7': line('legacy-v1', '1.6.7') }

  it('moves a line to the new stable version and refreshes its metadata', () => {
    const next = recordRelease(versions, segments[2], release('v2.0.47'), feeds)
    expect(Object.keys(next)).toEqual(['2.0.47', '1.6.7'])
    expect(next['2.0.47']).toEqual({
      metadata: { segmentId: 'current-v2', segmentType: 'latest' },
      minCompatibleVersion: '1.7.0',
      description: 'current',
      channels: { latest: { version: '2.0.47', feedUrls: feeds }, rc: null, beta: null }
    })
    expect(versions['2.0.19'].channels.latest?.version).toBe('2.0.19')
  })

  it('keeps the line key for prereleases and fills only that channel', () => {
    const next = recordRelease(versions, segments[2], release('v2.1.0-beta.1'), feeds)
    expect(Object.keys(next)).toEqual(['2.0.19', '1.6.7'])
    expect(next['2.0.19'].channels.latest?.version).toBe('2.0.19')
    expect(next['2.0.19'].channels.beta).toEqual({ version: '2.1.0-beta.1', feedUrls: feeds })
  })

  it('stores locked lines under their locked version and new lines under the base version', () => {
    expect(Object.keys(recordRelease(versions, segments[1], release('v2.0.0'), feeds))).toEqual([
      '2.0.19',
      '2.0.0',
      '1.6.7'
    ])
    const next = recordRelease({}, segments[2], release('v2.3.0-rc.1'), feeds)
    expect(Object.keys(next)).toEqual(['2.3.0'])
    expect(Object.keys(next['2.3.0'])).toEqual(['metadata', 'minCompatibleVersion', 'description', 'channels'])
  })

  it('keeps the field order and extra fields of an existing line', () => {
    const odd = {
      '2.0.19': { channels: line('x', '2.0.19').channels, note: 'keep', metadata: { segmentId: 'current-v2' } }
    }
    const next = recordRelease(
      odd as unknown as Record<string, ReleaseLine>,
      segments[2],
      release('v2.1.0-beta.1'),
      feeds
    )
    expect(Object.keys(next['2.0.19'])).toEqual(['channels', 'note', 'metadata', 'minCompatibleVersion', 'description'])
  })

  it('serializes with two-space indentation and a final newline', () => {
    expect(serializeManifest({ lastUpdated: 'now', versions: {} })).toBe(
      '{\n  "lastUpdated": "now",\n  "versions": {}\n}\n'
    )
  })
})

describe('checkFeeds', () => {
  const served = (body: string, status = 200) => Promise.resolve(new Response(body, { status }))

  it('checks both mirrors for stable releases', async () => {
    const fetcher = vi.fn((url: string) => served(url.includes('/cn/') ? 'version: 2.0.46' : 'version: 2.0.47'))
    const warn = vi.fn()
    const ready = await checkFeeds(release('v2.0.47'), { github: R2, gitcode: `${R2}/cn` }, warn, fetcher)
    expect(ready).toEqual({ github: true, gitcode: false })
    expect(fetcher).toHaveBeenCalledWith(`${R2}/latest.yml`, { method: 'GET', redirect: 'follow' })
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('checks only github for prereleases and survives network errors', async () => {
    const fetcher = vi.fn(() => Promise.reject(new Error('offline')))
    const warn = vi.fn()
    const ready = await checkFeeds(release('v2.1.0-rc.1'), { github: R2, gitcode: R2 }, warn, fetcher)
    expect(ready).toEqual({ github: false, gitcode: true })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher).toHaveBeenCalledWith(`${R2}/rc.yml`, expect.anything())
  })

  it('treats HTTP errors as not ready', async () => {
    const ready = await checkFeeds(release('v2.1.0-beta.1'), { github: R2, gitcode: R2 }, vi.fn(), () =>
      served('', 404)
    )
    expect(ready.github).toBe(false)
  })
})
