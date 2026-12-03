/**
 * Installs bun into ~/.easyidea/bin; MCP servers configured with `npx`/`bunx` run on it. Run by the main
 * process (IPC App_InstallBunBinary, and the journal-submission helper) without arguments.
 *
 * A bun archive shipped with the app (resources/bun/<archive>) is used when present; otherwise it is
 * downloaded from EASYIDEA_BUN_RELEASE_BASE_URL (if set), EasyIdea's mirror, then bun's GitHub releases.
 * Windows always gets the "baseline" build (no AVX2 needed); Windows on Arm runs the x64 build.
 *
 * Exit codes: 0 installed, 101 no bun build for this platform, 102 could not mark bun executable,
 * 103 download or unpack failed, 104 that failure also left ~/.easyidea/bin in an unknown state,
 * 100 unexpected error.
 */
const fs = require('fs')
const { tmpdir } = require('os')
const path = require('path')
const StreamZip = require('node-stream-zip')

const { discard, downloadFirstAvailable } = require('./download')
const { BIN_DIR, onAlpineLinux, removeBinDirIfEmpty, runInstaller } = require('./managed-bin')

const BUN_VERSION = '1.3.1'
const RELEASE_BASES = [
  process.env.EASYIDEA_BUN_RELEASE_BASE_URL,
  'https://gitcode.com/easyidea/bun/releases/download',
  'https://github.com/oven-sh/bun/releases/download'
].filter(Boolean)

const BUN_SYSTEM = { darwin: 'darwin', win32: 'windows', linux: 'linux' }

/**
 * The release archive name, e.g. `bun-linux-aarch64-musl.zip`; undefined when bun has no such build.
 * Windows on Arm gets the x64 build. "baseline" builds (no AVX2) exist for x64 on Windows and Linux only.
 */
function bunArchive(platform, arch, musl, baseline) {
  const system = BUN_SYSTEM[platform]
  if (!system || (arch !== 'x64' && arch !== 'arm64')) return undefined
  const cpu = arch === 'x64' || platform === 'win32' ? 'x64' : 'aarch64'
  if (musl && platform !== 'linux') return undefined
  if (baseline && (cpu !== 'x64' || platform === 'darwin')) return undefined
  return `bun-${system}-${cpu}${musl ? '-musl' : ''}${baseline ? '-baseline' : ''}.zip`
}

/** The archive shipped with the app, if any: the packaged resources folder first, then a development checkout. */
function shippedArchive(archiveName) {
  const candidates = [
    process.resourcesPath && path.join(process.resourcesPath, 'bun', archiveName),
    path.join(__dirname, '..', 'bun', archiveName),
    path.join(process.cwd(), 'resources', 'bun', archiveName)
  ]
  return candidates.find((candidate) => candidate && fs.existsSync(candidate))
}

/** Extracts every file entry of the zip, flattened, into bin. Returns 102 when a file cannot be made executable. */
async function unpack(archive, platform) {
  const zip = new StreamZip.async({ file: archive })
  for (const entry of Object.values(await zip.entries())) {
    if (entry.isDirectory) continue
    const name = path.basename(entry.name)
    const target = path.join(BIN_DIR, name)
    await zip.extract(entry.name, target)
    if (platform !== 'win32') {
      try {
        fs.chmodSync(target, 0o755)
      } catch {
        console.error(`Could not make ${name} executable`)
        return 102
      }
    }
    console.log(`  ${entry.name} -> ${target}`)
  }
  await zip.close()
  return 0
}

async function installBun() {
  const { platform, arch } = process
  const musl = onAlpineLinux()
  const baseline = platform === 'win32'
  const label = `${platform}-${arch}${musl ? ' (musl)' : ''}${baseline ? ' (baseline)' : ''}`
  const archiveName = bunArchive(platform, arch, musl, baseline)
  console.log(`bun ${BUN_VERSION} for ${label}`)
  if (!archiveName) {
    console.error(`bun publishes no build for ${label}`)
    return 101
  }

  fs.mkdirSync(BIN_DIR, { recursive: true })
  const archive = path.join(tmpdir(), archiveName)
  try {
    const shipped = shippedArchive(archiveName)
    if (shipped) {
      console.log(`Using the archive shipped with the app: ${shipped}`)
      fs.copyFileSync(shipped, archive)
    } else {
      const urls = [...new Set(RELEASE_BASES.map((base) => `${base}/bun-v${BUN_VERSION}/${archiveName}`))]
      const used = await downloadFirstAvailable(urls, archive, { viaPowerShell: true })
      console.log(`Downloaded ${used}`)
    }
    console.log(`Unpacking ${archiveName} into ${BIN_DIR}`)
    const unpacked = await unpack(archive, platform)
    if (unpacked !== 0) return unpacked
    discard(archive)
    console.log(`bun ${BUN_VERSION} is installed in ${BIN_DIR}`)
    return 0
  } catch (error) {
    console.error(`bun was not installed: ${error.message}`)
    discard(archive)
    return removeBinDirIfEmpty() ? 103 : 104
  }
}

runInstaller('bun', installBun)
