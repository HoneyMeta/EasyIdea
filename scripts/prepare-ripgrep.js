/**
 * Stages the official ripgrep release binary (https://github.com/BurntSushi/ripgrep, MIT OR Unlicense) for a
 * target platform/arch into build/ripgrep/<platform>-<arch>/ (rg[.exe] + its licence files). before-pack.js
 * ships that folder as the `ripgrep` extra resource; in development src/main/utils/ripgrep.ts uses it directly.
 *
 *   node scripts/prepare-ripgrep.js [--platform win32|darwin|linux] [--arch x64|arm64] [--optional]
 *
 * Defaults to the current platform/arch. --optional turns a failure into a warning (used by `pnpm dev`, which
 * falls back to a system `rg`).
 */
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')

const { downloadWithRedirects } = require('../resources/scripts/download')

const RIPGREP_VERSION = '15.1.0'
const RIPGREP_GITHUB_BASE = 'https://github.com/BurntSushi/ripgrep/releases/download'
const RIPGREP_STAGE_ROOT = path.join(__dirname, '..', 'build', 'ripgrep')
const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000
const LICENSE_FILES = ['COPYING', 'LICENSE-MIT', 'UNLICENSE']

/**
 * Release asset per `<platform>-<arch>`, with the SHA-256 GitHub publishes for it (the `digest` of the
 * 15.1.0 release assets). Downloads come from GitHub proxies that can serve truncated files with a 200
 * status, so every archive is checked against these.
 */
const RIPGREP_ASSETS = {
  'win32-x64': {
    target: 'x86_64-pc-windows-msvc',
    kind: 'zip',
    sha256: '124510b94b6baa3380d051fdf4650eaa80a302c876d611e9dba0b2e18d87493a'
  },
  'win32-arm64': {
    target: 'aarch64-pc-windows-msvc',
    kind: 'zip',
    sha256: '00d931fb5237c9696ca49308818edb76d8eb6fc132761cb2a1bd616b2df02f8e'
  },
  'darwin-arm64': {
    target: 'aarch64-apple-darwin',
    kind: 'tar.gz',
    sha256: '378e973289176ca0c6054054ee7f631a065874a352bf43f0fa60ef079b6ba715'
  },
  'darwin-x64': {
    target: 'x86_64-apple-darwin',
    kind: 'tar.gz',
    sha256: '64811cb24e77cac3057d6c40b63ac9becf9082eedd54ca411b475b755d334882'
  },
  'linux-x64': {
    target: 'x86_64-unknown-linux-musl',
    kind: 'tar.gz',
    sha256: '1c9297be4a084eea7ecaedf93eb03d058d6faae29bbc57ecdaf5063921491599'
  },
  'linux-arm64': {
    target: 'aarch64-unknown-linux-gnu',
    kind: 'tar.gz',
    sha256: '2b661c6ef508e902f388e9098d9c4c5aca72c87b55922d94abdba830b4dc885e'
  }
}

/** Where to fetch a release asset, in order (GitHub itself is often unreachable from China). */
function ripgrepUrls(archiveName) {
  const file = `${RIPGREP_VERSION}/${encodeURIComponent(archiveName)}`
  const github = `${RIPGREP_GITHUB_BASE}/${file}`
  return [
    process.env.EASYIDEA_RIPGREP_MIRROR_BASE &&
      `${process.env.EASYIDEA_RIPGREP_MIRROR_BASE.replace(/\/+$/, '')}/${file}`,
    `https://gh-proxy.com/${github}`,
    `https://ghfast.top/${github}`,
    github
  ].filter(Boolean)
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}

/** Download the first source that yields a file with the expected hash; returns the URL used. */
async function downloadVerified(urls, destinationPath, expectedSha256) {
  const partPath = `${destinationPath}.part`
  const failures = []
  for (const url of urls) {
    try {
      fs.rmSync(partPath, { force: true })
      await downloadWithRedirects(url, partPath, { idleTimeoutMs: DOWNLOAD_IDLE_TIMEOUT_MS })
      const actual = sha256File(partPath)
      if (actual !== expectedSha256) {
        throw new Error(`SHA-256 mismatch (got ${actual}, ${fs.statSync(partPath).size} bytes)`)
      }
      fs.renameSync(partPath, destinationPath)
      return url
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      failures.push(`${url}: ${message}`)
      console.warn(`[prepare-ripgrep] ${url} failed: ${message}`)
    } finally {
      fs.rmSync(partPath, { force: true })
    }
  }
  throw new Error(
    `Could not download ${path.basename(destinationPath)} from any source. Set EASYIDEA_RIPGREP_MIRROR_BASE to a ` +
      `mirror of the BurntSushi/ripgrep releases, or put the file at ${destinationPath}.\n` +
      failures.join('\n')
  )
}

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || `${command} exited with ${result.status}`).trim())
  }
}

/**
 * Unpacks the archive. Windows' own bsdtar (System32\tar.exe, Windows 10+) reads zip; a GNU tar earlier on
 * PATH (Git for Windows, MSYS) does not, so it is called by absolute path.
 */
function extractArchive(archivePath, kind, destination) {
  fs.mkdirSync(destination, { recursive: true })
  if (kind === 'zip') {
    if (process.platform === 'win32') {
      const systemTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
      if (fs.existsSync(systemTar)) {
        run(systemTar, ['-xf', archivePath, '-C', destination])
      } else {
        run('powershell.exe', [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destination.replace(/'/g, "''")}' -Force`
        ])
      }
    } else {
      run('unzip', ['-q', '-o', archivePath, '-d', destination])
    }
    return
  }
  run('tar', ['-xzf', archivePath, '-C', destination])
}

function readManifest(targetDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(targetDir, 'manifest.json'), 'utf8'))
  } catch {
    return null
  }
}

async function prepareRipgrep({ platform = process.platform, arch = process.arch } = {}) {
  const key = `${platform}-${arch}`
  const asset = RIPGREP_ASSETS[key]
  if (!asset) {
    throw new Error(`No ripgrep release asset is pinned for ${key}`)
  }

  const binaryName = platform === 'win32' ? 'rg.exe' : 'rg'
  const targetDir = path.join(RIPGREP_STAGE_ROOT, key)
  const binaryPath = path.join(targetDir, binaryName)
  const manifest = readManifest(targetDir)
  if (
    manifest &&
    manifest.version === RIPGREP_VERSION &&
    manifest.sha256 === asset.sha256 &&
    fs.existsSync(binaryPath)
  ) {
    return targetDir
  }

  const archiveName = `ripgrep-${RIPGREP_VERSION}-${asset.target}.${asset.kind}`
  const cacheDir = path.join(RIPGREP_STAGE_ROOT, '.cache')
  fs.mkdirSync(cacheDir, { recursive: true })
  const archivePath = path.join(cacheDir, archiveName)

  let archiveUrl = 'cache'
  if (!fs.existsSync(archivePath) || sha256File(archivePath) !== asset.sha256) {
    fs.rmSync(archivePath, { force: true })
    archiveUrl = await downloadVerified(ripgrepUrls(archiveName), archivePath, asset.sha256)
  }

  const extractRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'easyidea-ripgrep-'))
  try {
    extractArchive(archivePath, asset.kind, extractRoot)
    const packageDir = path.join(extractRoot, `ripgrep-${RIPGREP_VERSION}-${asset.target}`)
    if (!fs.existsSync(path.join(packageDir, binaryName))) {
      throw new Error(`${archiveName} does not contain ${binaryName}`)
    }

    fs.rmSync(targetDir, { recursive: true, force: true })
    fs.mkdirSync(targetDir, { recursive: true })
    fs.copyFileSync(path.join(packageDir, binaryName), binaryPath)
    if (platform !== 'win32') {
      fs.chmodSync(binaryPath, 0o755)
    }
    for (const licenseFile of LICENSE_FILES) {
      const source = path.join(packageDir, licenseFile)
      if (fs.existsSync(source)) {
        fs.copyFileSync(source, path.join(targetDir, licenseFile))
      }
    }
  } finally {
    fs.rmSync(extractRoot, { recursive: true, force: true })
  }

  fs.writeFileSync(
    path.join(targetDir, 'manifest.json'),
    JSON.stringify(
      {
        name: 'ripgrep',
        version: RIPGREP_VERSION,
        license: 'MIT OR Unlicense',
        homepage: 'https://github.com/BurntSushi/ripgrep',
        platform,
        arch,
        archiveName,
        archiveUrl,
        sha256: asset.sha256,
        preparedAt: new Date().toISOString()
      },
      null,
      2
    ),
    'utf8'
  )
  return targetDir
}

if (require.main === module) {
  const args = process.argv.slice(2)
  const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
  const optional = args.includes('--optional')

  prepareRipgrep({ platform: valueOf('--platform'), arch: valueOf('--arch') })
    .then((targetDir) => {
      process.stdout.write(`${targetDir}\n`)
    })
    .catch((error) => {
      const message = error instanceof Error ? error.stack || error.message : String(error)
      if (optional) {
        console.warn(`[prepare-ripgrep] ripgrep not staged, falling back to a system rg: ${message}`)
        return
      }
      process.stderr.write(`${message}\n`)
      process.exit(1)
    })
}

module.exports = {
  RIPGREP_VERSION,
  prepareRipgrep
}
