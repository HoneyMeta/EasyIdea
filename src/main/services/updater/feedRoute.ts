/**
 * Choosing where the updater downloads from.
 *
 * The update manifest (UpdateConfigUrl) lists release lines keyed by version. Each line says which app
 * versions may move to it (`minCompatibleVersion`) and, per channel, the target version and a feed URL
 * per mirror. Old installs therefore step through intermediate releases instead of jumping straight to
 * a version they cannot migrate to.
 */
import { FeedUrl, type UpdateMirror, UpgradeChannel } from '@shared/config/constant'
import type { GenericServerOptions } from 'builder-util-runtime'
import semver from 'semver'

export interface ChannelRelease {
  version: string
  feedUrls: Record<UpdateMirror, string>
}

export interface ReleaseLine {
  minCompatibleVersion: string
  description: string
  channels: Record<'latest' | 'rc' | 'beta', ChannelRelease | null>
}

export interface UpdateManifest {
  lastUpdated: string
  versions: Record<string, ReleaseLine>
}

export interface ResolvedRoute {
  config: ChannelRelease
  channel: UpgradeChannel
}

/** Below this version there is no safe way to update without the manifest. */
const OLDEST_VERSION_WITH_DIRECT_ROUTE = '1.7.0'

/**
 * Newest release line the current version may move to that offers `wanted`. For rc/beta, a stable
 * release on the same line that is at least as new wins, so testers are not left behind on a pre-release.
 */
export function resolveRoute(
  currentVersion: string,
  wanted: UpgradeChannel,
  manifest: UpdateManifest
): ResolvedRoute | null {
  const newestFirst = Object.keys(manifest.versions).sort(semver.rcompare)

  for (const key of newestFirst) {
    const line = manifest.versions[key]
    const release = line.channels[wanted]
    if (!release || !semver.gte(currentVersion, line.minCompatibleVersion)) continue

    const stable = line.channels[UpgradeChannel.LATEST]
    if (wanted !== UpgradeChannel.LATEST && stable && semver.gte(stable.version, release.version)) {
      return { config: stable, channel: UpgradeChannel.LATEST }
    }
    return { config: release, channel: wanted }
  }
  return null
}

/** Feed used when the manifest cannot be fetched or has no route; null for versions too old to risk it. */
export function fallbackFeedFor(currentVersion: string): string | null {
  return semver.gte(currentVersion, OLDEST_VERSION_WITH_DIRECT_ROUTE) ? FeedUrl.PRODUCTION : null
}

/** The channel a build belongs to, read from its pre-release tag (`2.1.0-beta.3` → beta). */
export function channelOfVersion(version: string): UpgradeChannel {
  if (version.includes(`-${UpgradeChannel.BETA}.`)) return UpgradeChannel.BETA
  if (version.includes(`-${UpgradeChannel.RC}.`)) return UpgradeChannel.RC
  return UpgradeChannel.LATEST
}

/**
 * Channel to request while the user is in the test programme. A stable build asks for the saved test
 * channel (rc by default); a pre-release build keeps its own channel only if that is still the saved one.
 */
export function testProgrammeChannel(appVersion: string, savedChannel: UpgradeChannel | undefined): UpgradeChannel {
  const running = channelOfVersion(appVersion)
  if (running === UpgradeChannel.LATEST) return savedChannel || UpgradeChannel.RC
  return savedChannel === running ? savedChannel : UpgradeChannel.LATEST
}

export function genericFeedOptions(channel: UpgradeChannel, url: string): GenericServerOptions {
  return {
    provider: 'generic',
    url: url.replace(/\/+$/, ''),
    channel,
    useMultipleRangeRequest: true
  }
}
