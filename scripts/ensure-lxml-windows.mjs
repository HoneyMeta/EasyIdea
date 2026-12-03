/**
 * Puts lxml into build/mineru-runtime/python-packages when it is not there, for the Windows packages.
 *
 * before-pack.js ships that folder's lxml as <resources>/python-packages, where the bundled Python finds
 * it (PythonRuntimeService, opencode/childEnv); offline DOCX validation needs it. The folder used to exist
 * only on the release machine, so a fresh clone built without lxml. This fetches the pinned lxml wheel for
 * the bundled CPython 3.13 (ABI cp313) and the target arch, checks its SHA-256 and unpacks it there.
 * A folder that already has lxml is left as it is.
 *
 *   node scripts/ensure-lxml-windows.mjs [x64|arm64] [--into <folder>]
 *
 * Sources, in order: EASYIDEA_PYPI_FILES_BASE (a mirror of https://files.pythonhosted.org/packages), the
 * Aliyun PyPI mirror, PyPI. A source that sends nothing for EASYIDEA_LXML_TIMEOUT_MS (30 s by default)
 * is given up for the next one. Wheels are cached in build/docx-python-wheels/win32-<arch>.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import StreamZip from 'node-stream-zip'

const require = createRequire(import.meta.url)
const { downloadWithRedirects } = require('../resources/scripts/download.js')

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

export const LXML_VERSION = '6.0.2'

/** The pinned wheels (https://pypi.org/pypi/lxml/6.0.2/json): folder under /packages/, file, SHA-256. */
export const LXML_WHEELS = {
  x64: {
    dir: 'fe/0a/4643ccc6bb8b143e9f9640aa54e38255f9d3b45feb2cbe7ae2ca47e8782e',
    file: 'lxml-6.0.2-cp313-cp313-win_amd64.whl',
    sha256: 'b30d46379644fbfc3ab81f8f82ae4de55179414651f110a1514f0b1f8f6cb2d7'
  },
  arm64: {
    dir: '31/ef/dcf1d29c3f530577f61e5fe2f1bd72929acf779953668a8a47a479ae6f26',
    file: 'lxml-6.0.2-cp313-cp313-win_arm64.whl',
    sha256: '13dcecc9946dca97b11b7c40d29fba63b55ab4170d3c0cf8c0c164343b9bfdcf'
  }
}

export const DEFAULT_LXML_FOLDER = path.join(ROOT, 'build', 'mineru-runtime', 'python-packages')
const IDLE_TIMEOUT_MS = Number(process.env.EASYIDEA_LXML_TIMEOUT_MS) || 30_000

const log = (message) => console.log(`[lxml] ${message}`)

/** Whether `folder` holds an importable lxml with its metadata. */
export function hasLxml(folder) {
  if (!fs.existsSync(path.join(folder, 'lxml', '__init__.py'))) return false
  return fs.readdirSync(folder).some((name) => /^lxml-.+\.dist-info$/.test(name))
}

function wheelUrls(wheel) {
  const tail = `${wheel.dir}/${wheel.file}`
  const mirror = process.env.EASYIDEA_PYPI_FILES_BASE?.replace(/\/+$/, '')
  return [
    mirror && `${mirror}/${tail}`,
    // the Tsinghua mirror refuses direct file downloads (403)
    `https://mirrors.aliyun.com/pypi/packages/${tail}`,
    `https://files.pythonhosted.org/packages/${tail}`
  ].filter(Boolean)
}

const sha256Of = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

/** The wheel in `cacheDir`, downloaded from the first source that gives the pinned bytes. */
async function fetchWheel(wheel, cacheDir, download) {
  const target = path.join(cacheDir, wheel.file)
  if (fs.existsSync(target) && sha256Of(target) === wheel.sha256) {
    log(`Using cached ${target}`)
    return target
  }
  fs.mkdirSync(cacheDir, { recursive: true })
  const partial = `${target}.part`
  const failures = []
  for (const url of wheelUrls(wheel)) {
    try {
      log(`Downloading ${url}`)
      await download(url, partial, { idleTimeoutMs: IDLE_TIMEOUT_MS })
      const actual = sha256Of(partial)
      if (actual !== wheel.sha256) throw new Error(`SHA-256 mismatch (got ${actual})`)
      fs.renameSync(partial, target)
      return target
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      log(`  failed: ${reason}`)
      failures.push(`${url}: ${reason}`)
    } finally {
      fs.rmSync(partial, { force: true })
    }
  }
  throw new Error(
    `Could not download ${wheel.file} from any source. Set EASYIDEA_PYPI_FILES_BASE to a mirror of ` +
      `files.pythonhosted.org/packages, or put the wheel at ${target}.\n${failures.join('\n')}`
  )
}

/** A wheel is a zip whose root holds the package folders and the .dist-info folder. */
async function unpackWheel(wheelFile, folder) {
  fs.mkdirSync(folder, { recursive: true })
  const zip = new StreamZip.async({ file: wheelFile })
  try {
    await zip.extract(null, folder)
  } finally {
    await zip.close()
  }
}

/**
 * Makes sure `folder` has lxml for Windows on `arch`; answers the folder. `cacheDir` and `download`
 * (resources/scripts/download.js's signature) are there for tests.
 */
export async function ensureWindowsLxml({
  arch = 'x64',
  folder = DEFAULT_LXML_FOLDER,
  cacheDir = path.join(ROOT, 'build', 'docx-python-wheels', `win32-${arch}`),
  download = downloadWithRedirects
} = {}) {
  if (hasLxml(folder)) {
    log(`lxml is already in ${folder}`)
    return folder
  }
  const wheel = LXML_WHEELS[arch]
  if (!wheel) throw new Error(`No pinned lxml wheel for Windows on ${arch}`)
  const wheelFile = await fetchWheel(wheel, cacheDir, download)
  await unpackWheel(wheelFile, folder)
  if (!hasLxml(folder)) throw new Error(`${wheel.file} did not unpack lxml into ${folder}`)
  log(`Unpacked lxml ${LXML_VERSION} (${wheel.file}) into ${folder}`)
  return folder
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  const intoAt = args.indexOf('--into')
  const folder = intoAt >= 0 ? path.resolve(args[intoAt + 1]) : DEFAULT_LXML_FOLDER
  const [arch = 'x64'] = intoAt >= 0 ? args.filter((_, index) => index !== intoAt && index !== intoAt + 1) : args
  try {
    await ensureWindowsLxml({ arch, folder })
  } catch (error) {
    console.error(`[lxml] ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
