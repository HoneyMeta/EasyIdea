/**
 * Writes build/third-party-licenses/THIRD_PARTY_LICENSES.txt: name, version, licence and licence text of
 * every third-party package EasyIdea ships. electron-builder strips LICENSE/NOTICE files from node_modules
 * and the production bundles drop licence comments, so this file carries the notices instead;
 * scripts/before-pack.js generates it and ships it as <resources>/THIRD_PARTY_LICENSES.txt.
 *
 * Packages come from:
 *   1. the production dependency closure of the root package.json (what electron-builder copies into
 *      app.asar: dependencies, optionalDependencies and required peers, followed through node_modules);
 *   2. the packages Vite bundled into out/ (main, preload, renderer, workers), recorded by the
 *      `bundled-packages` plugin in electron.vite.config.ts under build/third-party-licenses/bundled/;
 *   3. binaries staged next to the app (build/ripgrep);
 *   4. vendors' binaries that ship inside npm packages without their licence files (DirectML.dll and
 *      dxcompiler.dll in onnxruntime-node), from third_party/redistributables/.
 * Identical licence texts are printed once.
 *
 *   node scripts/generate-third-party-licenses.mjs [--out <file>]
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outputDir = path.join(projectRoot, 'build', 'third-party-licenses')
const bundledDir = path.join(outputDir, 'bundled')
const defaultOutputFile = path.join(outputDir, 'THIRD_PARTY_LICENSES.txt')

const LICENSE_FILE_PATTERN =
  /^(licen[cs]es?|copying|unlicense|notices?|copyright|third[-_]?party[-_]?notices)([-._][\w.-]*)?$/i
const MAX_LICENSE_FILE_BYTES = 2 * 1024 * 1024

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function realDir(dir) {
  try {
    return fs.realpathSync(dir)
  } catch {
    return null
  }
}

/** Node-style lookup of `name` from `fromDir`, following pnpm's symlinked layout. */
function resolvePackageDir(name, fromDir) {
  let dir = fromDir
  for (;;) {
    const candidate = path.join(dir, 'node_modules', name)
    if (fs.existsSync(path.join(candidate, 'package.json'))) {
      return realDir(candidate)
    }
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

function isFirstParty(dir) {
  const relative = path.relative(projectRoot, dir)
  return !relative.startsWith('..') && !path.isAbsolute(relative) && !relative.split(path.sep).includes('node_modules')
}

function dependencyNames(pkg) {
  const names = new Map()
  for (const name of Object.keys(pkg.dependencies ?? {})) names.set(name, false)
  for (const name of Object.keys(pkg.optionalDependencies ?? {})) names.set(name, true)
  for (const name of Object.keys(pkg.peerDependencies ?? {})) {
    if (!names.has(name) && !pkg.peerDependenciesMeta?.[name]?.optional) names.set(name, false)
  }
  return names
}

/** Production closure of the root package; returns real package dirs (first-party workspace dirs excluded). */
function collectProductionClosure() {
  const rootPkg = readJson(path.join(projectRoot, 'package.json'))
  const packages = new Set()
  const visited = new Set()
  const missing = []
  const queue = [{ dir: projectRoot, pkg: rootPkg }]

  while (queue.length > 0) {
    const { dir, pkg } = queue.shift()
    for (const [name, optional] of dependencyNames(pkg)) {
      const depDir = resolvePackageDir(name, dir)
      if (!depDir) {
        if (!optional) missing.push(`${name} (required by ${pkg.name ?? dir})`)
        continue
      }
      if (visited.has(depDir)) continue
      visited.add(depDir)
      const depPkg = readJson(path.join(depDir, 'package.json'))
      if (!depPkg) continue
      if (!isFirstParty(depDir)) packages.add(depDir)
      queue.push({ dir: depDir, pkg: depPkg })
    }
  }
  return { packages, missing }
}

/** Package dirs Vite bundled, as recorded at build time. */
function collectBundledPackages() {
  const packages = new Set()
  if (!fs.existsSync(bundledDir)) return { packages, sources: [] }
  const sources = fs.readdirSync(bundledDir).filter((file) => file.endsWith('.json'))
  for (const file of sources) {
    for (const dir of readJson(path.join(bundledDir, file)) ?? []) {
      const resolved = realDir(dir)
      if (resolved && !isFirstParty(resolved) && fs.existsSync(path.join(resolved, 'package.json'))) {
        packages.add(resolved)
      }
    }
  }
  return { packages, sources }
}

function licenseIdOf(pkg) {
  const { license, licenses } = pkg
  if (typeof license === 'string' && license.trim()) return license.trim()
  if (license && typeof license === 'object' && license.type) return String(license.type)
  if (Array.isArray(licenses) && licenses.length > 0) {
    return licenses
      .map((entry) => (typeof entry === 'string' ? entry : entry?.type))
      .filter(Boolean)
      .join(' OR ')
  }
  return 'UNKNOWN'
}

function sourceUrlOf(pkg) {
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url
  return pkg.homepage || repo || ''
}

function readLicenseFiles(dir) {
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter((entry) => entry.isFile() && LICENSE_FILE_PATTERN.test(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const file = path.join(dir, entry.name)
      if (fs.statSync(file).size > MAX_LICENSE_FILE_BYTES) {
        console.warn(`[third-party-licenses] skipping oversized ${file}`)
        return []
      }
      const text = fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').trim()
      return text ? [{ file: entry.name, text }] : []
    })
}

function describePackage(dir) {
  const pkg = readJson(path.join(dir, 'package.json'))
  if (!pkg?.name) return null
  const author = typeof pkg.author === 'string' ? pkg.author : pkg.author?.name
  return {
    name: pkg.name,
    version: pkg.version ?? '',
    license: licenseIdOf(pkg),
    author: author ?? '',
    source: sourceUrlOf(pkg),
    files: readLicenseFiles(dir)
  }
}

/** Binaries shipped as extra resources, with their staged licence files. */
function describeStagedBinaries() {
  const components = []
  const ripgrepRoot = path.join(projectRoot, 'build', 'ripgrep')
  if (fs.existsSync(ripgrepRoot)) {
    const staged = fs
      .readdirSync(ripgrepRoot)
      .map((name) => path.join(ripgrepRoot, name))
      .find((dir) => fs.existsSync(path.join(dir, 'manifest.json')))
    if (staged) {
      const manifest = readJson(path.join(staged, 'manifest.json'))
      components.push({
        name: 'ripgrep',
        version: manifest?.version ?? '',
        license: manifest?.license ?? 'MIT OR Unlicense',
        source: manifest?.homepage ?? 'https://github.com/BurntSushi/ripgrep',
        files: readLicenseFiles(staged).filter((entry) => entry.file !== 'manifest.json')
      })
    }
  }
  return components
}

/**
 * Licence files kept in third_party/redistributables/<folder>/ for binaries that npm packages ship without
 * them; each folder has a component.json with the name, version, licence and source.
 */
export function describeVendoredNotices(root = path.join(projectRoot, 'third_party', 'redistributables')) {
  if (!fs.existsSync(root)) return []
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const dir = path.join(root, entry.name)
      const meta = readJson(path.join(dir, 'component.json'))
      if (!meta?.name) return []
      return [
        {
          name: meta.name,
          version: meta.version ?? '',
          license: meta.license ?? '',
          source: meta.source ?? '',
          files: readLicenseFiles(dir)
        }
      ]
    })
}

function normalizeForDedupe(text) {
  return text.replace(/\s+/g, ' ').trim()
}

const MIT_PERMISSION_NOTICE = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`

const canonicalText = (text) =>
  text
    .replace(/[“”‘’'`]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
const MIT_KEY = canonicalText(MIT_PERMISSION_NOTICE)
const COPYRIGHT_LINE = /^\s*(copyright\b|\(c\)|©)/i
const MIT_TITLE_LINE = /^\s*\(?(the\s+)?mit\s+licen[cs]e\)?\s*(\(mit\))?\s*$/i

/**
 * A standard MIT licence is its copyright lines plus the fixed permission notice. Returns the copyright
 * lines when `text` is exactly that (so the notice can be printed once), otherwise null.
 */
function splitStandardMit(text) {
  const copyrights = []
  const body = []
  for (const line of text.split('\n')) {
    if (COPYRIGHT_LINE.test(line)) copyrights.push(line.trim())
    else if (!MIT_TITLE_LINE.test(line)) body.push(line)
  }
  return canonicalText(body.join('\n')) === MIT_KEY ? copyrights : null
}

function render(components, { missing, bundledSources }) {
  const textIds = new Map()
  const texts = []
  const addText = (key, file, text, user) => {
    let id = textIds.get(key)
    if (!id) {
      id = texts.length + 1
      textIds.set(key, id)
      texts.push({ id, file, text, users: [] })
    }
    texts[id - 1].users.push(user)
    return id
  }

  for (const component of components) {
    const user = `${component.name} ${component.version}`.trim()
    component.copyrights = []
    component.textRefs = component.files.map((entry) => {
      const mitCopyrights = splitStandardMit(entry.text)
      if (mitCopyrights) {
        component.copyrights.push(...mitCopyrights)
        return addText('mit', 'MIT License', MIT_PERMISSION_NOTICE, user)
      }
      const key = crypto.createHash('sha256').update(normalizeForDedupe(entry.text)).digest('hex')
      return addText(key, entry.file, entry.text, user)
    })
  }

  // A package without a licence file refers to the text most packages with the same licence id use.
  const usage = new Map()
  for (const component of components) {
    for (const id of component.textRefs) {
      const counts = usage.get(component.license) ?? new Map()
      counts.set(id, (counts.get(id) ?? 0) + 1)
      usage.set(component.license, counts)
    }
  }
  for (const component of components) {
    if (component.textRefs.length > 0 || component.license === 'UNKNOWN' || /^see /i.test(component.license)) continue
    const counts = usage.get(component.license)
    if (!counts) continue
    const [id] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
    component.textRefs = [id]
    component.inferredText = true
    texts[id - 1].users.push(`${component.name} ${component.version}`.trim())
  }

  const byLicense = new Map()
  for (const component of components) byLicense.set(component.license, (byLicense.get(component.license) ?? 0) + 1)

  const lines = [
    'EasyIdea - third-party software notices',
    '=======================================',
    '',
    'EasyIdea is free software licensed under the GNU Affero General Public License, version 3 only (AGPL-3.0-only).',
    'It includes the third-party components listed below. Each is distributed under its own',
    'licence, reproduced in the second part of this file; those terms apply to that component only.',
    'Identical licence texts are printed once. For the standard MIT licence, the copyright lines of',
    'each component are listed with the component and the permission notice is printed once.',
    'Electron and Chromium notices ship separately as LICENSE.electron.txt and LICENSES.chromium.html.',
    '',
    `Components: ${components.length}. Distinct licence texts: ${texts.length}.`,
    'Licences: ' +
      [...byLicense.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([id, count]) => `${id} (${count})`)
        .join(', '),
    ''
  ]
  if (bundledSources.length === 0) {
    lines.push('Note: generated without the Vite bundle records; packages compiled into out/ may be missing.', '')
  }
  if (missing.length > 0) {
    lines.push(`Note: ${missing.length} declared dependencies were not installed and are not listed.`, '')
  }

  lines.push('-'.repeat(100), 'COMPONENTS', '-'.repeat(100), '')
  for (const component of components) {
    const refs = component.textRefs.map((id) => `#${id}`).join(', ')
    const textNote =
      component.textRefs.length === 0
        ? 'no licence text in package'
        : component.inferredText
          ? `text ${refs} (no licence file in package)`
          : `text ${refs}`
    lines.push(`${component.name} ${component.version}`.trim())
    lines.push(`  License: ${component.license}; ${textNote}`)
    for (const copyright of new Set(component.copyrights)) lines.push(`  ${copyright}`)
    if (component.inferredText && component.author) lines.push(`  Author: ${component.author}`)
    if (component.source) lines.push(`  Source: ${component.source}`)
  }

  lines.push('', '-'.repeat(100), 'LICENCE TEXTS', '-'.repeat(100))
  for (const entry of texts) {
    const users =
      entry.users.length > 6
        ? `${entry.users.slice(0, 6).join(', ')} and ${entry.users.length - 6} more`
        : entry.users.join(', ')
    lines.push('', `#${entry.id} (${entry.file}) - ${users}`, '', entry.text, '')
  }
  return `${lines.join('\n')}\n`
}

export function generateThirdPartyLicenses({ outputFile = defaultOutputFile } = {}) {
  const production = collectProductionClosure()
  const bundled = collectBundledPackages()
  if (bundled.sources.length === 0) {
    console.warn(
      '[third-party-licenses] no Vite bundle records in build/third-party-licenses/bundled; run `electron-vite build` first'
    )
  }

  const byKey = new Map()
  for (const dir of [...production.packages, ...bundled.packages]) {
    const component = describePackage(dir)
    if (!component) continue
    byKey.set(
      `${component.name}@${component.version}`,
      byKey.get(`${component.name}@${component.version}`) ?? component
    )
  }
  const components = [...byKey.values(), ...describeStagedBinaries(), ...describeVendoredNotices()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version, undefined, { numeric: true })
  )

  const content = render(components, { missing: production.missing, bundledSources: bundled.sources })
  fs.mkdirSync(path.dirname(outputFile), { recursive: true })
  fs.writeFileSync(outputFile, content, 'utf8')

  const withoutText = components.filter((component) => component.files.length === 0).length
  console.log(
    `[third-party-licenses] ${components.length} components (${production.packages.size} from node_modules, ` +
      `${bundled.packages.size} bundled), ${withoutText} without a licence file, ` +
      `${(Buffer.byteLength(content) / 1024).toFixed(0)} KiB -> ${path.relative(projectRoot, outputFile)}`
  )
  return outputFile
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2)
  const outIndex = args.indexOf('--out')
  generateThirdPartyLicenses(outIndex >= 0 ? { outputFile: path.resolve(args[outIndex + 1]) } : {})
}
