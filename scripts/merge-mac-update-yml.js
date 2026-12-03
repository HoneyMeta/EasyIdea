#!/usr/bin/env node

const fs = require('fs')
const path = require('path')
const YAML = require('yaml')

function printHelp() {
  console.log(`Usage: node scripts/merge-mac-update-yml.js [options]

Options:
  --dir <release-dir>     Release directory containing latest-mac-arm64.yml and latest-mac-x64.yml
  --arm64 <file>          Path to the arm64 update metadata file
  --x64 <file>            Path to the x64 update metadata file
  --output <file>         Output path for merged latest-mac.yml
  --help                  Show this help message

Examples:
  node scripts/merge-mac-update-yml.js --dir /path/to/release
  node scripts/merge-mac-update-yml.js \\
    --arm64 /path/to/latest-mac-arm64.yml \\
    --x64 /path/to/latest-mac-x64.yml \\
    --output /path/to/latest-mac.yml`)
}

function parseArgs(argv) {
  const options = {
    dir: null,
    arm64: null,
    x64: null,
    output: null
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]

    if (arg === '--dir') {
      options.dir = argv[i + 1]
      i += 1
    } else if (arg === '--arm64') {
      options.arm64 = argv[i + 1]
      i += 1
    } else if (arg === '--x64') {
      options.x64 = argv[i + 1]
      i += 1
    } else if (arg === '--output') {
      options.output = argv[i + 1]
      i += 1
    } else if (arg === '--help') {
      printHelp()
      process.exit(0)
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }

  if (options.dir) {
    const dir = path.resolve(options.dir)
    options.arm64 = options.arm64 || path.join(dir, 'latest-mac-arm64.yml')
    options.x64 = options.x64 || path.join(dir, 'latest-mac-x64.yml')
    options.output = options.output || path.join(dir, 'latest-mac.yml')
  }

  if (!options.arm64 || !options.x64 || !options.output) {
    throw new Error('Missing required arguments. Pass --dir <release-dir> or specify --arm64, --x64 and --output.')
  }

  options.arm64 = path.resolve(options.arm64)
  options.x64 = path.resolve(options.x64)
  options.output = path.resolve(options.output)
  return options
}

function readYaml(file) {
  if (!fs.existsSync(file)) {
    throw new Error(`File not found: ${file}`)
  }

  return YAML.parse(fs.readFileSync(file, 'utf8'))
}

function normalizeFiles(info, sourceLabel) {
  if (Array.isArray(info.files) && info.files.length > 0) {
    return info.files.map((file) => ({ ...file }))
  }

  if (typeof info.path === 'string' && typeof info.sha512 === 'string') {
    return [{ url: info.path, sha512: info.sha512 }]
  }

  throw new Error(`${sourceLabel} does not contain a valid files list`)
}

function ensureSameField(field, arm64Info, x64Info) {
  const arm64Value = arm64Info[field]
  const x64Value = x64Info[field]

  if (arm64Value == null || x64Value == null) {
    return arm64Value ?? x64Value
  }

  if (JSON.stringify(arm64Value) !== JSON.stringify(x64Value)) {
    throw new Error(`Cannot merge mac update metadata: field "${field}" differs between arm64 and x64`)
  }

  return arm64Value
}

function compareReleaseDate(a, b) {
  const aTime = Date.parse(a || '') || 0
  const bTime = Date.parse(b || '') || 0
  return Math.max(aTime, bTime)
}

function sortFiles(files) {
  return [...files].sort((left, right) => {
    const leftZip = left.url.endsWith('.zip') ? 0 : 1
    const rightZip = right.url.endsWith('.zip') ? 0 : 1
    if (leftZip !== rightZip) {
      return leftZip - rightZip
    }
    return left.url.localeCompare(right.url)
  })
}

function mergeFiles(arm64Files, x64Files) {
  const byUrl = new Map()

  for (const file of [...arm64Files, ...x64Files]) {
    const existing = byUrl.get(file.url)
    byUrl.set(file.url, existing ? { ...existing, ...file } : { ...file })
  }

  return sortFiles(Array.from(byUrl.values()))
}

function buildMergedInfo(arm64Info, x64Info) {
  const version = ensureSameField('version', arm64Info, x64Info)
  const releaseName = ensureSameField('releaseName', arm64Info, x64Info)
  const releaseNotes = ensureSameField('releaseNotes', arm64Info, x64Info)
  const minimumSystemVersion = ensureSameField('minimumSystemVersion', arm64Info, x64Info)
  const stagingPercentage = ensureSameField('stagingPercentage', arm64Info, x64Info)
  const files = mergeFiles(normalizeFiles(arm64Info, 'arm64 metadata'), normalizeFiles(x64Info, 'x64 metadata'))

  const merged = {
    version,
    files,
    path: files[0]?.url,
    sha512: files[0]?.sha512,
    releaseDate: new Date(compareReleaseDate(arm64Info.releaseDate, x64Info.releaseDate) || Date.now()).toISOString()
  }

  if (releaseName != null) {
    merged.releaseName = releaseName
  }
  if (releaseNotes != null) {
    merged.releaseNotes = releaseNotes
  }
  if (minimumSystemVersion != null) {
    merged.minimumSystemVersion = minimumSystemVersion
  }
  if (stagingPercentage != null) {
    merged.stagingPercentage = stagingPercentage
  }

  return merged
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  const arm64Info = readYaml(options.arm64)
  const x64Info = readYaml(options.x64)
  const mergedInfo = buildMergedInfo(arm64Info, x64Info)

  fs.mkdirSync(path.dirname(options.output), { recursive: true })
  const document = new YAML.Document(mergedInfo)
  const releaseNotesNode = document.get('releaseNotes', true)
  if (releaseNotesNode && YAML.isScalar(releaseNotesNode)) {
    releaseNotesNode.type = YAML.Scalar.BLOCK_LITERAL
  }
  fs.writeFileSync(options.output, String(document))

  console.log(`Merged mac update metadata written to ${options.output}`)
  console.log(`Included files:`)
  for (const file of mergedInfo.files) {
    console.log(`- ${file.url}`)
  }
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
