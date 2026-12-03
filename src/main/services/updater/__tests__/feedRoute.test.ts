import { FeedUrl, UpdateConfigUrl, UpgradeChannel } from '@shared/config/constant'
import { describe, expect, it } from 'vitest'

import {
  channelOfVersion,
  type ChannelRelease,
  fallbackFeedFor,
  genericFeedOptions,
  type ReleaseLine,
  resolveRoute,
  testProgrammeChannel,
  type UpdateManifest
} from '../feedRoute'

const release = (version: string, feedTag = `v${version}`): ChannelRelease => ({
  version,
  feedUrls: { github: `https://github.com/test/${feedTag}`, gitcode: `https://gitcode.com/test/${feedTag}` }
})

const line = (minCompatibleVersion: string, channels: Partial<ReleaseLine['channels']> = {}): ReleaseLine => ({
  minCompatibleVersion,
  description: '',
  channels: { latest: null, rc: null, beta: null, ...channels }
})

const manifest = (versions: Record<string, ReleaseLine>): UpdateManifest => ({
  lastUpdated: '2025-01-05T00:00:00Z',
  versions
})

/** A v1 line with all three channels and an empty v2 line that needs 1.7.0+. */
const v1WithEmptyV2 = manifest({
  '1.6.7': line('1.0.0', {
    latest: release('1.6.7'),
    rc: release('1.7.0-rc.1'),
    beta: release('1.7.0-beta.3')
  }),
  '2.0.0': line('1.7.0')
})

const target = (current: string, wanted: UpgradeChannel, m: UpdateManifest) => {
  const route = resolveRoute(current, wanted, m)
  return route && { version: route.config.version, channel: route.channel }
}

describe('resolveRoute', () => {
  it.each([
    ['1.5.0', UpgradeChannel.LATEST, '1.6.7', UpgradeChannel.LATEST],
    ['1.5.0', UpgradeChannel.RC, '1.7.0-rc.1', UpgradeChannel.RC],
    ['1.5.0', UpgradeChannel.BETA, '1.7.0-beta.3', UpgradeChannel.BETA],
    // a newer line without the wanted channel is skipped
    ['1.8.0', UpgradeChannel.LATEST, '1.6.7', UpgradeChannel.LATEST],
    ['1.8.0', UpgradeChannel.RC, '1.7.0-rc.1', UpgradeChannel.RC]
  ])('from %s on %s goes to %s', (current, wanted, version, channel) => {
    expect(target(current, wanted, v1WithEmptyV2)).toEqual({ version, channel })
  })

  it('returns the feed URLs of the chosen release', () => {
    expect(resolveRoute('1.5.0', UpgradeChannel.LATEST, v1WithEmptyV2)?.config).toEqual(release('1.6.7'))
  })

  it('finds nothing below every minCompatibleVersion', () => {
    expect(resolveRoute('0.9.0', UpgradeChannel.LATEST, v1WithEmptyV2)).toBeNull()
  })

  it('finds nothing when no line offers the channel', () => {
    const stableOnly = manifest({ '1.6.7': line('1.0.0', { latest: release('1.6.7') }) })
    expect(resolveRoute('1.5.0', UpgradeChannel.RC, stableOnly)).toBeNull()
  })

  describe('pre-release vs stable on the same line', () => {
    it('prefers stable when it is at least as new as the rc', () => {
      const m = manifest({ '1.7.0': line('1.0.0', { latest: release('1.7.0'), rc: release('1.7.0-rc.1') }) })
      expect(target('1.6.0', UpgradeChannel.RC, m)).toEqual({ version: '1.7.0', channel: UpgradeChannel.LATEST })
    })

    it('prefers stable when it is newer than the beta', () => {
      const m = manifest({ '1.7.0': line('1.0.0', { latest: release('1.7.0'), beta: release('1.6.8-beta.1') }) })
      expect(target('1.6.0', UpgradeChannel.BETA, m)).toEqual({ version: '1.7.0', channel: UpgradeChannel.LATEST })
    })

    it('keeps the rc when it is newer than stable', () => {
      const m = manifest({ '1.7.0': line('1.0.0', { latest: release('1.6.7'), rc: release('1.7.0-rc.1') }) })
      expect(target('1.6.0', UpgradeChannel.RC, m)).toEqual({ version: '1.7.0-rc.1', channel: UpgradeChannel.RC })
    })

    it('keeps the beta when it is newer than stable', () => {
      const m = manifest({ '1.7.0': line('1.0.0', { latest: release('1.6.7'), beta: release('1.7.0-beta.5') }) })
      expect(target('1.6.0', UpgradeChannel.BETA, m)).toEqual({
        version: '1.7.0-beta.5',
        channel: UpgradeChannel.BETA
      })
    })

    it('asks for stable directly without comparing it with itself', () => {
      const m = manifest({ '1.7.0': line('1.0.0', { latest: release('1.7.0'), rc: release('1.7.0-rc.1') }) })
      expect(target('1.6.0', UpgradeChannel.LATEST, m)).toEqual({ version: '1.7.0', channel: UpgradeChannel.LATEST })
    })
  })

  describe('stepping through intermediate releases', () => {
    it('holds 1.6.x on v1 until 1.7.0, then allows v2', () => {
      expect(target('1.6.3', UpgradeChannel.LATEST, v1WithEmptyV2)?.version).toBe('1.6.7')
      expect(target('1.6.7', UpgradeChannel.LATEST, v1WithEmptyV2)?.version).toBe('1.6.7')

      const withV2 = manifest({ ...v1WithEmptyV2.versions, '2.0.0': line('1.7.0', { latest: release('2.0.0') }) })
      expect(target('1.7.0', UpgradeChannel.LATEST, withV2)?.version).toBe('2.0.0')
    })

    const chain = manifest({
      '1.7.5': line('1.0.0', { latest: release('1.7.5') }),
      '2.0.0': line('1.7.0', { latest: release('2.0.0') }),
      '2.1.6': line('2.0.0', { latest: release('2.1.6', 'latest') })
    })

    it.each([
      ['1.6.3', '1.7.5'],
      ['1.7.5', '2.0.0'],
      ['2.0.0', '2.1.6'],
      ['2.1.6', '2.1.6']
    ])('moves %s to %s', (current, next) => {
      expect(target(current, UpgradeChannel.LATEST, chain)?.version).toBe(next)
    })

    it('walks the whole chain one hop at a time', () => {
      const hops: string[] = []
      let current = '1.6.3'
      for (let i = 0; i < 4; i++) {
        current = resolveRoute(current, UpgradeChannel.LATEST, chain)!.config.version
        hops.push(current)
      }
      expect(hops).toEqual(['1.7.5', '2.0.0', '2.1.6', '2.1.6'])
    })

    it('uses the per-mirror feed of the final release', () => {
      expect(resolveRoute('2.0.0', UpgradeChannel.LATEST, chain)?.config.feedUrls.github).toBe(
        'https://github.com/test/latest'
      )
    })
  })
})

describe('fallbackFeedFor', () => {
  it('refuses versions below 1.7.0', () => {
    expect(fallbackFeedFor('1.6.9')).toBeNull()
  })

  it('uses the production release domain from 1.7.0 on', () => {
    expect(fallbackFeedFor('1.7.0')).toBe('https://releases.honeymeta.com')
    expect(fallbackFeedFor('2.0.46')).toBe(FeedUrl.PRODUCTION)
  })
})

describe('update endpoints', () => {
  it('serves installers from the production release domain', () => {
    expect(FeedUrl.PRODUCTION).toBe('https://releases.honeymeta.com')
    expect(FeedUrl.GITHUB_LATEST).toBe('https://releases.honeymeta.com')
  })

  it('reads the manifest from the official site for both mirrors', () => {
    expect(UpdateConfigUrl.GITHUB).toBe('https://officialsite.honeymeta.com/EasyIdeaUpdate.json')
    expect(UpdateConfigUrl.GITCODE).toBe('https://officialsite.honeymeta.com/EasyIdeaUpdate.json')
  })
})

describe('genericFeedOptions', () => {
  it('builds a generic provider feed with range requests and no trailing slash', () => {
    expect(genericFeedOptions(UpgradeChannel.LATEST, 'https://releases.honeymeta.com//')).toEqual({
      provider: 'generic',
      url: 'https://releases.honeymeta.com',
      channel: 'latest',
      useMultipleRangeRequest: true
    })
  })
})

describe('channels for the test programme', () => {
  it('reads the channel from the version tag', () => {
    expect(channelOfVersion('2.1.0')).toBe(UpgradeChannel.LATEST)
    expect(channelOfVersion('2.1.0-rc.2')).toBe(UpgradeChannel.RC)
    expect(channelOfVersion('2.1.0-beta.1')).toBe(UpgradeChannel.BETA)
  })

  it('lets a stable build join the saved channel, rc by default', () => {
    expect(testProgrammeChannel('2.1.0', undefined)).toBe(UpgradeChannel.RC)
    expect(testProgrammeChannel('2.1.0', UpgradeChannel.BETA)).toBe(UpgradeChannel.BETA)
  })

  it('moves a pre-release build back to stable when the saved channel differs', () => {
    expect(testProgrammeChannel('2.1.0-beta.1', UpgradeChannel.BETA)).toBe(UpgradeChannel.BETA)
    expect(testProgrammeChannel('2.1.0-beta.1', UpgradeChannel.RC)).toBe(UpgradeChannel.LATEST)
  })
})
