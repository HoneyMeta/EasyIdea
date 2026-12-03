import crypto from 'node:crypto'
import fs from 'node:fs'
import https from 'node:https'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import StreamZip from 'node-stream-zip'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.join(__dirname, '..')

const DRAWIO_VERSION = 'v29.7.8'
const DRAWIO_RELEASE_URL = `https://github.com/jgraph/drawio/releases/download/${DRAWIO_VERSION}/draw.war`
// SHA-256 GitHub publishes for this release asset (its `digest`). Every source below, the proxies and
// EASYIDEA_DRAWIO_WAR_URL included, must deliver exactly this file; anything else is thrown away.
export const DRAWIO_WAR_SHA256 = 'f5dfa124584dc172a272498c7fd1c62b5c64c9652f784a1331974c4a91712cb4'
// 国内网络常拉不动 GitHub release：依次尝试 自建镜像(env) → GitHub 加速代理 → 官方源。
// 注意 NJU/清华的 github-release 镜像未收录 jgraph/drawio，不要往那指。
const DRAWIO_WAR_SOURCES = [
  process.env.EASYIDEA_DRAWIO_WAR_URL,
  `https://ghfast.top/${DRAWIO_RELEASE_URL}`,
  `https://gh-proxy.com/${DRAWIO_RELEASE_URL}`,
  DRAWIO_RELEASE_URL
].filter(Boolean)
// A source that sends nothing for this long (no connection, or a stalled transfer) is given up for the next one.
const IDLE_TIMEOUT_MS = Number(process.env.EASYIDEA_DRAWIO_TIMEOUT_MS) || 30_000
const cacheDir = path.join(rootDir, '.cache', 'drawio')
const archivePath = path.join(cacheDir, `${DRAWIO_VERSION}.war`)
const targetDir = path.join(rootDir, 'src', 'renderer', 'public', 'drawio')
const versionFilePath = path.join(targetDir, '.version')

const removableEntries = new Set(['META-INF', 'WEB-INF'])

function log(message) {
  console.log(`[drawio-assets] ${message}`)
}

function pathExists(targetPath) {
  try {
    fs.accessSync(targetPath)
    return true
  } catch {
    return false
  }
}

function shouldPrepareAssets() {
  if (!pathExists(targetDir)) return true
  if (!pathExists(path.join(targetDir, 'index.html'))) return true
  if (!pathExists(versionFilePath)) return true

  try {
    return fs.readFileSync(versionFilePath, 'utf8').trim() !== DRAWIO_VERSION
  } catch {
    return true
  }
}

export function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}

/** Throws unless the file is the pinned draw.war. */
export function verifyDrawioArchive(filePath, expectedSha256 = DRAWIO_WAR_SHA256) {
  const actual = sha256File(filePath)
  if (actual !== expectedSha256) {
    throw new Error(`SHA-256 mismatch for draw.war (got ${actual}, ${fs.statSync(filePath).size} bytes)`)
  }
}

function ensureDirectory(targetPath) {
  fs.mkdirSync(targetPath, { recursive: true })
}

function downloadFile(url, destination) {
  ensureDirectory(path.dirname(destination))

  return new Promise((resolve, reject) => {
    let fileStream = null
    const fail = (error) => {
      fileStream?.destroy()
      reject(error)
    }
    const request = https.get(
      url,
      {
        headers: {
          'User-Agent': 'EasyIdea'
        }
      },
      (response) => {
        if (
          response.statusCode &&
          response.statusCode >= 300 &&
          response.statusCode < 400 &&
          response.headers.location
        ) {
          response.resume()
          downloadFile(response.headers.location, destination).then(resolve).catch(reject)
          return
        }

        if (response.statusCode !== 200) {
          reject(new Error(`Download failed with status ${response.statusCode}`))
          response.resume()
          return
        }

        fileStream = fs.createWriteStream(destination)
        response.on('error', fail)
        response.pipe(fileStream)
        fileStream.on('finish', () => {
          fileStream.close(resolve)
        })
        fileStream.on('error', fail)
      }
    )

    request.setTimeout(IDLE_TIMEOUT_MS, () => {
      request.destroy(new Error(`no data for ${IDLE_TIMEOUT_MS / 1000} s`))
    })
    request.on('error', fail)
  })
}

async function extractArchive(archiveFilePath, destination) {
  ensureDirectory(destination)
  const zip = new StreamZip.async({ file: archiveFilePath })

  try {
    await zip.extract(null, destination)
  } finally {
    await zip.close()
  }
}

async function prepareDrawioAssets() {
  if (!shouldPrepareAssets()) {
    log(`Assets already prepared at ${targetDir}`)
    return
  }

  ensureDirectory(cacheDir)

  if (pathExists(archivePath)) {
    try {
      verifyDrawioArchive(archivePath)
      log(`Using cached archive ${archivePath}`)
    } catch (error) {
      log(
        `Cached archive is not the expected file (${error instanceof Error ? error.message : error}); downloading again`
      )
      fs.rmSync(archivePath, { force: true })
    }
  }

  if (!pathExists(archivePath)) {
    let lastError = null
    let downloaded = false
    for (const sourceUrl of DRAWIO_WAR_SOURCES) {
      try {
        log(`Downloading ${sourceUrl}`)
        await downloadFile(sourceUrl, archivePath)
        verifyDrawioArchive(archivePath)
        downloaded = true
        break
      } catch (error) {
        lastError = error
        log(`Download failed from ${sourceUrl}: ${error instanceof Error ? error.message : error}`)
        fs.rmSync(archivePath, { force: true })
      }
    }
    if (!downloaded) {
      const reason = lastError instanceof Error ? lastError.message : String(lastError)
      throw new Error(
        `Could not download draw.io ${DRAWIO_VERSION} (draw.war) from any source; the last error was: ${reason}. ` +
          `Set EASYIDEA_DRAWIO_WAR_URL to a reachable copy of draw.war (SHA-256 ${DRAWIO_WAR_SHA256}), or put the file at ${archivePath}.`
      )
    }
  }

  fs.rmSync(targetDir, { recursive: true, force: true })
  ensureDirectory(targetDir)

  log(`Extracting draw.io ${DRAWIO_VERSION} to ${targetDir}`)
  await extractArchive(archivePath, targetDir)

  for (const entry of removableEntries) {
    const entryPath = path.join(targetDir, entry)
    if (pathExists(entryPath)) {
      fs.rmSync(entryPath, { recursive: true, force: true })
    }
  }

  fs.writeFileSync(versionFilePath, `${DRAWIO_VERSION}\n`, 'utf8')
  log(`Prepared draw.io assets (${DRAWIO_VERSION})`)
}

// run by `pnpm drawio:prepare` (node scripts/ensure-drawio-assets.mjs); importing it (tests) does nothing
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await prepareDrawioAssets()
}
