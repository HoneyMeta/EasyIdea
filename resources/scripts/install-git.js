const fs = require('fs')
const path = require('path')
const os = require('os')
const https = require('https')
const { spawnSync } = require('child_process')
const StreamZip = require('node-stream-zip')
const { downloadWithRedirects } = require('./download')

// IntelliJ 式按需安装：系统没有 git 时自动下载便携 git 到 ~/.easyidea/git-runtime。
// Windows=MinGit 布局(cmd/git.exe)，macOS=dugite-native 布局(bin/git + libexec/git-core)。
// 下载源：
// - Windows 首选 npmmirror 的 git-for-windows 公开二进制镜像（国内直连快、无需自建），
//   回退 GitHub dugite-native 官方资产
// - macOS 走 GitHub dugite-native（npmmirror 无 mac 便携 git；可用 env 指定自建镜像）
const GIT_RUNTIME_TAG = process.env.EASYIDEA_GIT_RUNTIME_TAG || 'v2.47.3'
const MINGIT_VERSION = process.env.EASYIDEA_MINGIT_VERSION || '2.47.3'
const MINGIT_MIRROR_BASE =
  process.env.EASYIDEA_MINGIT_MIRROR_BASE || 'https://registry.npmmirror.com/-/binary/git-for-windows'
// 可选自建镜像（mac 或 Windows 兜底）：资产命名 dugite-native-<tag>-<windows|macOS>-<x64|arm64>.tar.gz
const GIT_MIRROR_BASE = process.env.EASYIDEA_GIT_RUNTIME_MIRROR_BASE || ''

const GITHUB_HEADERS = {
  'User-Agent': 'EasyIdea/2.x',
  Accept: 'application/vnd.github+json'
}

function requestJson(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: GITHUB_HEADERS }, (response) => {
        let payload = ''
        response.setEncoding('utf8')
        response.on('data', (chunk) => {
          payload += chunk
        })
        response.on('end', () => {
          if ((response.statusCode || 0) >= 400) {
            reject(new Error(`Request failed: ${response.statusCode} ${response.statusMessage || ''}`.trim()))
            return
          }
          try {
            resolve(JSON.parse(payload))
          } catch (error) {
            reject(error)
          }
        })
      })
      .on('error', reject)
  })
}

function platformTokens() {
  const platformToken = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macOS' : null
  const archToken = process.arch === 'arm64' ? 'arm64' : 'x64'
  return { platformToken, archToken }
}

function getRuntimeDir() {
  return path.join(os.homedir(), '.easyidea', 'git-runtime')
}

function getBinaryPath(runtimeDir) {
  return process.platform === 'win32' ? path.join(runtimeDir, 'cmd', 'git.exe') : path.join(runtimeDir, 'bin', 'git')
}

function isInstalled(runtimeDir) {
  const manifestPath = path.join(runtimeDir, 'git-runtime-manifest.json')
  if (!fs.existsSync(manifestPath) || !fs.existsSync(getBinaryPath(runtimeDir))) {
    return false
  }
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    return manifest.tag === GIT_RUNTIME_TAG
  } catch {
    return false
  }
}

function extractTarGz(archivePath, targetDir) {
  // Windows 10+ 自带 bsdtar，macOS 自带 tar。MSYS/GNU tar 会把 "C:\..." 当远程主机，
  // 统一转正斜杠并在失败时带 --force-local 重试。
  const archiveArg = archivePath.replace(/\\/g, '/')
  const targetArg = targetDir.replace(/\\/g, '/')
  const attempts = [
    ['-xzf', archiveArg, '-C', targetArg],
    ['--force-local', '-xzf', archiveArg, '-C', targetArg]
  ]
  let lastError = null
  for (const args of attempts) {
    const result = spawnSync('tar', args, { encoding: 'utf8' })
    if (result.error) {
      lastError = result.error
      continue
    }
    if (result.status === 0) {
      return
    }
    lastError = new Error((result.stderr || result.stdout || `tar exited with ${result.status}`).trim())
  }
  throw lastError || new Error('tar extraction failed')
}

async function resolveDownloadUrls() {
  const { platformToken, archToken } = platformTokens()
  if (!platformToken) {
    throw new Error(`Managed git runtime is only supported on win32/darwin, got ${process.platform}`)
  }

  const urls = []

  if (process.platform === 'win32') {
    // npmmirror 公开镜像：MinGit-<ver>-64-bit.zip / MinGit-<ver>-arm64.zip
    const mingitArchToken = process.arch === 'arm64' ? 'arm64' : '64-bit'
    urls.push(`${MINGIT_MIRROR_BASE}/v${MINGIT_VERSION}.windows.1/MinGit-${MINGIT_VERSION}-${mingitArchToken}.zip`)
  }

  if (GIT_MIRROR_BASE) {
    urls.push(
      `${GIT_MIRROR_BASE}/${GIT_RUNTIME_TAG}/dugite-native-${GIT_RUNTIME_TAG}-${platformToken}-${archToken}.tar.gz`
    )
  }

  // GitHub 官方资产名带构建 sha（如 dugite-native-v2.47.3-2b6f2f9-windows-x64.tar.gz），走 API 查真实名字
  try {
    const release = await requestJson(
      `https://api.github.com/repos/desktop/dugite-native/releases/tags/${GIT_RUNTIME_TAG}`
    )
    const pattern = new RegExp(`^dugite-native-.*-${platformToken}-${archToken}\\.tar\\.gz$`)
    const asset = (release.assets || []).find(
      (candidate) => typeof candidate.name === 'string' && pattern.test(candidate.name)
    )
    if (asset) {
      urls.push(asset.browser_download_url)
    }
  } catch (error) {
    console.warn(`GitHub API unavailable, will rely on mirror only: ${error instanceof Error ? error.message : error}`)
  }

  return urls
}

async function extractArchive(archivePath, targetDir) {
  if (archivePath.endsWith('.zip')) {
    const zip = new StreamZip.async({ file: archivePath })
    try {
      await zip.extract(null, targetDir)
    } finally {
      await zip.close()
    }
    return
  }
  extractTarGz(archivePath, targetDir)
}

async function installGitRuntime() {
  const runtimeDir = getRuntimeDir()

  if (isInstalled(runtimeDir)) {
    console.log(`Managed git runtime already installed at ${runtimeDir}`)
    return 0
  }

  const urls = await resolveDownloadUrls()

  let tempFilename = null
  let lastError = null
  for (const url of urls) {
    const candidateFilename = path.join(
      os.tmpdir(),
      `easyidea-git-runtime-${Date.now()}${url.endsWith('.zip') ? '.zip' : '.tar.gz'}`
    )
    try {
      console.log(`Downloading managed git runtime: ${url}`)
      await downloadWithRedirects(url, candidateFilename)
      tempFilename = candidateFilename
      break
    } catch (error) {
      lastError = error
      console.warn(`Download failed from ${url}: ${error instanceof Error ? error.message : error}`)
      fs.rmSync(candidateFilename, { force: true })
    }
  }
  if (!tempFilename) {
    throw lastError || new Error('All git runtime download sources failed')
  }

  // 先解压到临时目录再原子替换，避免半成品目录被当成已安装
  const stagingDir = `${runtimeDir}.staging-${Date.now()}`
  fs.rmSync(stagingDir, { recursive: true, force: true })
  fs.mkdirSync(stagingDir, { recursive: true })

  try {
    console.log(`Extracting to ${stagingDir}...`)
    await extractArchive(tempFilename, stagingDir)

    const stagedBinary = getBinaryPath(stagingDir)
    if (!fs.existsSync(stagedBinary)) {
      throw new Error(`Extracted archive missing expected git binary at ${stagedBinary}`)
    }
    if (process.platform !== 'win32') {
      fs.chmodSync(stagedBinary, 0o755)
    }

    fs.writeFileSync(
      path.join(stagingDir, 'git-runtime-manifest.json'),
      JSON.stringify(
        { tag: GIT_RUNTIME_TAG, platform: process.platform, arch: process.arch, installedAt: new Date().toISOString() },
        null,
        2
      ),
      'utf8'
    )

    fs.rmSync(runtimeDir, { recursive: true, force: true })
    fs.renameSync(stagingDir, runtimeDir)
    console.log(`Managed git runtime installed at ${runtimeDir}`)
    return 0
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true })
    fs.rmSync(tempFilename, { force: true })
  }
}

installGitRuntime()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(
      `Failed to install managed git runtime: ${error instanceof Error ? error.stack || error.message : error}`
    )
    process.exit(1)
  })
