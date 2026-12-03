/**
 * The release-line manifest (app-upgrade-config.json): which release each group of installed versions may
 * update to, per channel. The updater (src/main/services/updater/feedRoute.ts) reads the published copy, so
 * the JSON shape here must not change:
 *
 *   { lastUpdated, versions: { "<line version>": { metadata: { segmentId, segmentType }, minCompatibleVersion,
 *     description, channels: { latest|rc|beta: { version, feedUrls: { github, gitcode } } | null } } } }
 *
 * Release lines ("segments") are defined in config/app-upgrade-segments.json. This module holds the pure
 * logic; scripts/update-app-upgrade-config.ts is the command-line entry.
 */
import semver from 'semver'
import { parse as parseYaml } from 'yaml'

export const CHANNELS = ['latest', 'rc', 'beta'] as const
export type Channel = (typeof CHANNELS)[number]

export const MIRRORS = ['github', 'gitcode'] as const
export type Mirror = (typeof MIRRORS)[number]

export type FeedUrls = Record<Mirror, string>

/** Where a release's update files live when a segment does not say otherwise; `{{tag}}` is filled in. */
export const FALLBACK_FEED_TEMPLATE = 'https://github.com/HoneyMeta/honeymeta-clf/releases/download/{{tag}}'

export interface Segment {
  id: string
  type: 'legacy' | 'breaking' | 'latest'
  /** Which versions belong here: `exact` always wins, `excludeExact` always loses, then the semver `range`. */
  match: { range?: string; exact?: string[]; excludeExact?: string[] }
  /** The line is frozen at this version; releasing any other version into it is an error. */
  lockedVersion?: string
  minCompatibleVersion: string
  description: string
  channelTemplates?: Partial<Record<Channel, { feedTemplates?: Partial<FeedUrls> }>>
}

export interface ChannelRelease {
  version: string
  feedUrls: FeedUrls
}

export interface ReleaseLine {
  metadata?: { segmentId: string; segmentType?: string }
  minCompatibleVersion: string
  description: string
  channels: Record<Channel, ChannelRelease | null>
}

export interface UpgradeManifest {
  lastUpdated: string
  versions: Record<string, ReleaseLine>
}

export interface Release {
  /** The git tag without `refs/tags/`, e.g. `v2.1.0-beta.1`. */
  tag: string
  /** The normalized semantic version, e.g. `2.1.0-beta.1`. */
  version: string
  channel: Channel
}

/** The semantic version a tag names (`v2.1.0`, `refs/tags/2.1.0-rc.1` ...); throws for anything else. */
export function versionOfTag(tag: string): string {
  const version = semver.valid(semver.clean(tag, { loose: true }) ?? '', { loose: true })
  if (!version) throw new Error(`Tag "${tag}" is not a valid semantic version`)
  return version
}

/** `latest` for plain versions, `beta` / `rc` by the first prerelease label, null for other labels. */
export function channelOfVersion(version: string): Channel | null {
  const parsed = semver.parse(version, { loose: true })
  if (!parsed) return null
  if (parsed.prerelease.length === 0) return 'latest'
  const label = String(parsed.prerelease[0]).toLowerCase()
  return label === 'beta' || label === 'rc' ? label : null
}

export function stripTagRef(tag: string): string {
  return tag.startsWith('refs/tags/') ? tag.slice('refs/tags/'.length) : tag
}

function segmentMatches({ exact, excludeExact, range }: Segment['match'], version: string): boolean {
  if (exact?.includes(version)) return true
  if (excludeExact?.includes(version)) return false
  if (range && !semver.satisfies(version, range, { includePrerelease: true })) return false
  // A segment with an exact list only takes the listed versions, even when a range is given too.
  return exact ? false : Boolean(range)
}

/** The first segment that the version belongs to. */
export function findSegment(segments: Segment[], version: string): Segment | undefined {
  return segments.find((segment) => segmentMatches(segment.match, version))
}

/**
 * Feed URLs of a release for both mirrors, from the segment's templates for the channel or the fallback.
 * Prerelease channels have no separate gitcode build, so gitcode reuses the github template there.
 */
export function feedUrlsFor(segment: Segment, release: Release): FeedUrls {
  const templates = segment.channelTemplates?.[release.channel]?.feedTemplates
  const fill = (template: string) =>
    template.replace(/{{\s*tag\s*}}/gi, release.tag).replace(/{{\s*version\s*}}/gi, release.version)
  const githubTemplate = templates?.github ?? FALLBACK_FEED_TEMPLATE
  const gitcodeTemplate = release.channel === 'latest' ? (templates?.gitcode ?? FALLBACK_FEED_TEMPLATE) : githubTemplate
  return { github: fill(githubTemplate), gitcode: fill(gitcodeTemplate) }
}

/** The electron-updater manifest a channel publishes: latest.yml, rc.yml or beta.yml. */
export const manifestUrl = (feedUrl: string, channel: Channel) =>
  `${feedUrl.replace(/\/+$/, '')}/${channel === 'latest' ? 'latest' : channel}.yml`

type Fetcher = (url: string, init: { method: 'GET'; redirect: 'follow' }) => Promise<Response>

/**
 * Whether each mirror already serves the release's update manifest with the right version. Only stable
 * releases are checked on gitcode; prerelease channels count gitcode as ready.
 */
export async function checkFeeds(
  release: Release,
  feedUrls: FeedUrls,
  warn: (message: string, error?: unknown) => void,
  fetcher: Fetcher = fetch
): Promise<Record<Mirror, boolean>> {
  const ready: Record<Mirror, boolean> = { github: false, gitcode: release.channel !== 'latest' }
  const toCheck: Mirror[] = release.channel === 'latest' ? [...MIRRORS] : ['github']
  for (const mirror of toCheck) {
    const url = manifestUrl(feedUrls[mirror], release.channel)
    try {
      const response = await fetcher(url, { method: 'GET', redirect: 'follow' })
      if (!response.ok) {
        warn(`${mirror} manifest for ${release.tag} is not available (HTTP ${response.status}, ${url}).`)
        continue
      }
      const published = (parseYaml(await response.text()) as { version?: string } | null)?.version
      if (published === release.version) ready[mirror] = true
      else
        warn(
          `${mirror} manifest for ${release.tag} has version ${published ?? 'unknown'}, not ${release.version} (${url}).`
        )
    } catch (error) {
      warn(`Could not check the ${mirror} manifest for ${release.tag} (${url}).`, error)
    }
  }
  return ready
}

/** The key of the line that already belongs to the segment, if the manifest has one. */
const lineKeyOf = (versions: Record<string, ReleaseLine>, segmentId: string) =>
  Object.keys(versions).find((key) => versions[key].metadata?.segmentId === segmentId)

/**
 * The key a segment's line is stored under after this release: the locked version, the release itself for
 * stable releases, otherwise the line's current key or (for a new line) the release without its prerelease part.
 */
function lineKeyAfter(existingKey: string | undefined, segment: Segment, release: Release): string {
  if (segment.lockedVersion) return segment.lockedVersion
  if (release.channel === 'latest') return release.version
  if (existingKey) return existingKey
  const parsed = semver.parse(release.version, { loose: true })
  return parsed ? `${parsed.major}.${parsed.minor}.${parsed.patch}` : release.version
}

/** Release lines newest first. */
function newestFirst(versions: Record<string, ReleaseLine>): Record<string, ReleaseLine> {
  const keys = Object.keys(versions).sort((a, b) => semver.rcompare(a, b))
  return Object.fromEntries(keys.map((key) => [key, versions[key]]))
}

/**
 * The manifest's release lines with `release` recorded in its segment's line: the channel slot gets the
 * release, the line takes the segment's metadata, compatibility floor and description, and moves to its new
 * key when that changes. The input is not modified.
 */
export function recordRelease(
  versions: Record<string, ReleaseLine>,
  segment: Segment,
  release: Release,
  feedUrls: FeedUrls
): Record<string, ReleaseLine> {
  const next = { ...versions }
  const existingKey = lineKeyOf(next, segment.id)
  const key = lineKeyAfter(existingKey, segment, release)
  const previous = existingKey ? next[existingKey] : undefined
  if (existingKey && existingKey !== key) delete next[existingKey]

  const channels = Object.fromEntries(
    CHANNELS.map((channel) => [channel, previous?.channels?.[channel] ?? null])
  ) as ReleaseLine['channels']
  channels[release.channel] = { version: release.version, feedUrls }

  const updated: ReleaseLine = {
    metadata: { segmentId: segment.id, segmentType: segment.type },
    minCompatibleVersion: segment.minCompatibleVersion,
    description: segment.description,
    channels
  }
  // Spreading `previous` first keeps the key order (and any extra fields) an existing line has in the file.
  next[key] = previous ? { ...previous, ...updated } : updated
  return newestFirst(next)
}

/** The manifest as it is written to disk: two-space JSON with a final newline. */
export const serializeManifest = (manifest: UpgradeManifest) => `${JSON.stringify(manifest, null, 2)}\n`
