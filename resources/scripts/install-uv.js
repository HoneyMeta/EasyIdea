/**
 * Installs uv (Astral's Python package manager, which also provides uvx) into ~/.easyidea/bin for MCP
 * servers launched with `uvx`. Run by the main process (IPC App_InstallUvBinary) without arguments.
 *
 * Exit codes: 0 installed, 101 no uv build for this platform, 103 download or unpack failed,
 * 104 that failure also left ~/.easyidea/bin in an unknown state, 100 unexpected error.
 */
const { execFileSync } = require('child_process')
const fs = require('fs')
const { tmpdir } = require('os')
const path = require('path')
const StreamZip = require('node-stream-zip')

const { discard, downloadFirstAvailable } = require('./download')
const { BIN_DIR, onAlpineLinux, removeBinDirIfEmpty, runInstaller } = require('./managed-bin')

const UV_VERSION = '0.9.5'
/** EasyIdea's mirror first, then Astral's own GitHub releases. */
const RELEASE_BASES = [
  'https://gitcode.com/easyidea/uv/releases/download',
  'https://github.com/astral-sh/uv/releases/download'
]

/** Rust target CPU names by Node `os.arch()`. */
const RUST_CPU = { arm64: 'aarch64', ia32: 'i686', x64: 'x86_64', ppc64: 'powerpc64', ppc64le: 'powerpc64le' }
Object.assign(RUST_CPU, { riscv64: 'riscv64gc', s390x: 's390x', armv7l: 'armv7', armv6l: 'arm' })

/** Which CPUs uv publishes builds for, per system, and the rest of the target triple. */
const UV_TARGETS = {
  darwin: { cpus: ['arm64', 'x64'], system: 'apple-darwin', ext: 'tar.gz' },
  win32: { cpus: ['arm64', 'ia32', 'x64'], system: 'pc-windows-msvc', ext: 'zip' },
  linux: {
    cpus: ['arm64', 'ia32', 'ppc64', 'ppc64le', 'riscv64', 's390x', 'x64', 'armv7l'],
    system: 'unknown-linux-gnu',
    ext: 'tar.gz'
  },
  'linux-musl': { cpus: ['arm64', 'ia32', 'x64', 'armv6l', 'armv7l'], system: 'unknown-linux-musl', ext: 'tar.gz' }
}

/** The release archive name, e.g. `uv-x86_64-pc-windows-msvc.zip`; undefined when uv has no such build. */
function uvArchive(platform, arch, musl) {
  const target = UV_TARGETS[musl ? `${platform}-musl` : platform]
  if (!target || !target.cpus.includes(arch)) return undefined
  // 32-bit Arm builds are hard-float: ...-gnueabihf / ...-musleabihf.
  const abi = arch === 'armv6l' || arch === 'armv7l' ? 'eabihf' : ''
  return `uv-${RUST_CPU[arch]}-${target.system}${abi}.${target.ext}`
}

/** All files of a folder tree, at any depth. */
function filesUnder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? filesUnder(full) : [full]
  })
}

/** .tar.gz (macOS, Linux): unpacks with the system tar and copies every file, flattened and executable, into bin. */
function unpackTarball(archive) {
  const staging = path.join(tmpdir(), `uv-extract-${Date.now()}`)
  fs.mkdirSync(staging, { recursive: true })
  execFileSync('tar', ['-xzf', archive, '-C', staging], { stdio: 'inherit' })
  for (const file of filesUnder(staging)) {
    const target = path.join(BIN_DIR, path.basename(file))
    fs.copyFileSync(file, target)
    fs.chmodSync(target, 0o755)
    console.log(`  ${path.relative(staging, file)} -> ${target}`)
  }
  fs.rmSync(staging, { recursive: true })
}

/** .zip (Windows): extracts every file entry, flattened, into bin. */
async function unpackZip(archive) {
  const zip = new StreamZip.async({ file: archive })
  for (const entry of Object.values(await zip.entries())) {
    if (entry.isDirectory) continue
    const target = path.join(BIN_DIR, path.basename(entry.name))
    await zip.extract(entry.name, target)
    console.log(`  ${entry.name} -> ${target}`)
  }
  await zip.close()
}

async function installUv() {
  const { platform, arch } = process
  const musl = onAlpineLinux()
  const label = `${platform}-${arch}${musl ? ' (musl)' : ''}`
  const archiveName = uvArchive(platform, arch, musl)
  console.log(`uv ${UV_VERSION} for ${label}`)
  if (!archiveName) {
    console.error(`uv publishes no build for ${label}`)
    return 101
  }

  fs.mkdirSync(BIN_DIR, { recursive: true })
  const archive = path.join(tmpdir(), archiveName)
  try {
    await downloadFirstAvailable(
      RELEASE_BASES.map((base) => `${base}/${UV_VERSION}/${archiveName}`),
      archive
    )
    console.log(`Unpacking ${archiveName} into ${BIN_DIR}`)
    if (archiveName.endsWith('.tar.gz')) unpackTarball(archive)
    else await unpackZip(archive)
    fs.unlinkSync(archive)
    console.log(`uv ${UV_VERSION} is installed in ${BIN_DIR}`)
    return 0
  } catch (error) {
    console.error(`uv was not installed: ${error.message}`)
    discard(archive)
    return removeBinDirIfEmpty() ? 103 : 104
  }
}

runInstaller('uv', installUv)
