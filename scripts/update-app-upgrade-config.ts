/**
 * `pnpm update:upgrade-config --tag v2.1.0`: records a release in app-upgrade-config.json (the release-line
 * manifest the updater reads once it is published as EasyIdeaUpdate.json). See scripts/upgradeConfig.ts for
 * the file format and the rules.
 *
 * Before writing, the release's update manifest (latest.yml / rc.yml / beta.yml) must already be served by
 * its feed with the same version; `--dry-run --skip-release-checks` previews without that check.
 */
import fs from 'fs/promises'
import path from 'path'

import {
  channelOfVersion,
  checkFeeds,
  feedUrlsFor,
  findSegment,
  recordRelease,
  type Release,
  type Segment,
  serializeManifest,
  stripTagRef,
  type UpgradeManifest,
  versionOfTag
} from './upgradeConfig'

const ROOT = path.resolve(__dirname, '..')
const LOG_PREFIX = '[update-app-upgrade-config]'

const USAGE = `Usage: tsx scripts/update-app-upgrade-config.ts [options]

Options:
  --tag <tag>                   Release tag, e.g. v2.1.0. Defaults to $RELEASE_TAG, $GITHUB_REF_NAME or $TAG_NAME.
  --config <path>               The manifest to update (default: app-upgrade-config.json).
  --segments <path>             Release-line definitions (default: config/app-upgrade-segments.json).
  --is-prerelease <true|false>  Refuse the release when its version disagrees (a beta/rc suffix or not).
  --dry-run                     Print the new manifest instead of writing it.
  --skip-release-checks         Do not check that the feeds serve the release (only with --dry-run).
  --help                        Show this help.`

interface Options {
  tag?: string
  configPath: string
  segmentsPath: string
  /** From --is-prerelease: what the release was announced as. */
  announcedPrerelease?: boolean
  preview: boolean
  skipFeedCheck: boolean
}

function readOptions(argv: string[]): Options {
  const parsed: Options = {
    configPath: path.join(ROOT, 'app-upgrade-config.json'),
    segmentsPath: path.join(ROOT, 'config', 'app-upgrade-segments.json'),
    preview: false,
    skipFeedCheck: false
  }
  const rest = [...argv]
  while (rest.length > 0) {
    const arg = rest.shift() as string
    switch (arg) {
      case '--tag':
        parsed.tag = rest.shift()
        break
      case '--config':
        parsed.configPath = rest.shift() ?? parsed.configPath
        break
      case '--segments':
        parsed.segmentsPath = rest.shift() ?? parsed.segmentsPath
        break
      case '--is-prerelease':
        parsed.announcedPrerelease = rest.shift() === 'true'
        break
      case '--dry-run':
        parsed.preview = true
        break
      case '--skip-release-checks':
        parsed.skipFeedCheck = true
        break
      case '--help':
        console.log(USAGE)
        process.exit(0)
        break
      default:
        console.warn(`Unknown argument "${arg}" ignored`)
    }
  }
  if (parsed.skipFeedCheck && !parsed.preview) throw new Error('--skip-release-checks needs --dry-run')
  return parsed
}

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await fs.readFile(path.resolve(file), 'utf-8')) as T
}

async function run(): Promise<void> {
  const options = readOptions(process.argv.slice(2))
  const tag = options.tag ?? process.env.RELEASE_TAG ?? process.env.GITHUB_REF_NAME ?? process.env.TAG_NAME
  if (!tag) throw new Error('A release tag is required. Pass --tag or set RELEASE_TAG/GITHUB_REF_NAME.')

  const version = versionOfTag(tag)
  const channel = channelOfVersion(version)
  if (!channel) {
    console.warn(`${LOG_PREFIX} ${version} is not a beta, rc or stable version. Nothing to do.`)
    return
  }
  const { announcedPrerelease } = options
  if (announcedPrerelease !== undefined && announcedPrerelease !== (channel !== 'latest')) {
    const said = announcedPrerelease ? 'a prerelease' : 'a stable release'
    console.warn(`${LOG_PREFIX} ${version} was announced as ${said}, but its version says otherwise. Nothing to do.`)
    return
  }

  const [manifest, segmentFile] = await Promise.all([
    readJson<UpgradeManifest>(options.configPath),
    readJson<{ segments: Segment[] }>(options.segmentsPath)
  ])
  const segment = findSegment(segmentFile.segments, version)
  if (!segment) throw new Error(`No release line in ${options.segmentsPath} takes version ${version}`)
  if (segment.lockedVersion && segment.lockedVersion !== version) {
    throw new Error(`Segment ${segment.id} is locked to ${segment.lockedVersion}, but received ${version}`)
  }

  const release: Release = { tag: stripTagRef(tag), version, channel }
  const feedUrls = feedUrlsFor(segment, release)
  if (options.skipFeedCheck) {
    console.warn(`${LOG_PREFIX} Not checking whether the feeds serve ${version} (${channel}).`)
  } else {
    const ready = await checkFeeds(release, feedUrls, (message, error) =>
      error === undefined ? console.warn(`${LOG_PREFIX} ${message}`) : console.warn(`${LOG_PREFIX} ${message}`, error)
    )
    if (!ready.github) {
      throw new Error(
        `${LOG_PREFIX} The feeds do not serve ${version} (${channel}) yet. Try again once the release upload has finished.`
      )
    }
    if (!ready.gitcode) {
      console.warn(`${LOG_PREFIX} The gitcode feed is not ready for ${release.tag}; using the github feed URL for it.`)
      feedUrls.gitcode = feedUrls.github
    }
  }

  const updated: UpgradeManifest = {
    ...manifest,
    lastUpdated: new Date().toISOString(),
    versions: recordRelease(manifest.versions, segment, release, feedUrls)
  }
  const output = serializeManifest(updated)
  if (options.preview) {
    console.log('Dry run, nothing written. The manifest would be:\n')
    console.log(output)
    return
  }
  await fs.writeFile(options.configPath, output, 'utf-8')
  console.log(
    `✅ ${path.relative(process.cwd(), options.configPath)}: ${segment.id} (${channel}) now offers ${version}`
  )
}

run().catch((error) => {
  console.error('❌ app-upgrade-config.json was not updated:', error)
  process.exit(1)
})
