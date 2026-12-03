/**
 * Minimal ZIP reader/writer for OOXML packages.
 *
 * The reader keeps every entry's *compressed* bytes untouched so that a later
 * write can copy them verbatim: parts that were never edited come out of
 * `writeZip` bit-for-bit identical (same compressed stream, same CRC). Only
 * entries whose content was replaced are re-deflated.
 *
 * Supported: stored (0) and deflate (8) entries, data descriptors, UTF-8 names.
 * Not supported: encryption, multi-disk archives. ZIP64 archives are decoded
 * through fflate's `unzipSync` fallback (content preserved, compressed bytes
 * re-created on save).
 */
import { deflateSync, inflateSync, unzipSync } from 'fflate'

export interface ZipEntry {
  /** Entry name exactly as stored (decoded as UTF-8). */
  name: string
  /** Raw name bytes as stored in the archive (written back unchanged). */
  nameBytes: Uint8Array
  /** 0 = stored, 8 = deflate. */
  method: number
  flags: number
  dosTime: number
  dosDate: number
  crc32: number
  compressedSize: number
  uncompressedSize: number
  /** Compressed payload (a view into the source archive for untouched entries). */
  compressed: Uint8Array
  localExtra: Uint8Array
  centralExtra: Uint8Array
  comment: Uint8Array
  versionMadeBy: number
  versionNeeded: number
  internalAttrs: number
  externalAttrs: number
}

const textDecoder = new TextDecoder('utf-8')
const textEncoder = new TextEncoder()

let crcTable: Uint32Array | null = null

function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  crcTable = table
  return table
}

export function crc32(data: Uint8Array): number {
  const table = getCrcTable()
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) crc = table[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function u16(view: DataView, offset: number): number {
  return view.getUint16(offset, true)
}

function u32(view: DataView, offset: number): number {
  return view.getUint32(offset, true)
}

function findEndOfCentralDirectory(view: DataView): number {
  const minOffset = Math.max(0, view.byteLength - 22 - 0xffff)
  for (let offset = view.byteLength - 22; offset >= minOffset; offset--) {
    if (u32(view, offset) === 0x06054b50) return offset
  }
  return -1
}

function dosDateTimeNow(): { dosDate: number; dosTime: number } {
  const now = new Date()
  const year = Math.max(1980, now.getFullYear())
  return {
    dosDate: ((year - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate(),
    dosTime: (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2)
  }
}

/** Build an entry for new / replaced content (deflated unless it is a directory). */
export function createZipEntry(name: string, data: Uint8Array, template?: ZipEntry): ZipEntry {
  const isDirectory = name.endsWith('/')
  const compressed = isDirectory || data.length === 0 ? data : deflateSync(data, { level: 6 })
  const method = isDirectory || data.length === 0 ? 0 : 8
  const { dosDate, dosTime } = template ?? dosDateTimeNow()
  const nameBytes = template?.nameBytes ?? textEncoder.encode(name)
  const hasNonAscii = nameBytes.some((byte) => byte > 0x7f)
  return {
    name,
    nameBytes,
    method,
    // keep the UTF-8 flag if needed, drop data-descriptor / compression-option bits
    flags: hasNonAscii ? 0x0800 : 0,
    dosTime,
    dosDate,
    crc32: crc32(data),
    compressedSize: compressed.length,
    uncompressedSize: data.length,
    compressed,
    localExtra: new Uint8Array(0),
    centralExtra: new Uint8Array(0),
    comment: template?.comment ?? new Uint8Array(0),
    versionMadeBy: template?.versionMadeBy ?? 20,
    versionNeeded: 20,
    internalAttrs: template?.internalAttrs ?? 0,
    externalAttrs: template?.externalAttrs ?? 0
  }
}

function readZipFallback(bytes: Uint8Array): ZipEntry[] {
  const files = unzipSync(bytes)
  return Object.keys(files).map((name) => createZipEntry(name, files[name]))
}

/** Parse a ZIP archive. Entries are returned in central-directory order. */
export function readZip(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const eocd = findEndOfCentralDirectory(view)
  if (eocd < 0) throw new Error('Not a ZIP archive: end of central directory not found')
  const entryCount = u16(view, eocd + 10)
  const centralSize = u32(view, eocd + 12)
  const centralOffset = u32(view, eocd + 16)
  if (entryCount === 0xffff || centralOffset === 0xffffffff || centralSize === 0xffffffff) {
    return readZipFallback(bytes)
  }
  const entries: ZipEntry[] = []
  let offset = centralOffset
  for (let i = 0; i < entryCount; i++) {
    if (u32(view, offset) !== 0x02014b50) throw new Error(`Corrupt ZIP central directory at entry ${i}`)
    const versionMadeBy = u16(view, offset + 4)
    const versionNeeded = u16(view, offset + 6)
    const flags = u16(view, offset + 8)
    const method = u16(view, offset + 10)
    const dosTime = u16(view, offset + 12)
    const dosDate = u16(view, offset + 14)
    const crc = u32(view, offset + 16)
    const compressedSize = u32(view, offset + 20)
    const uncompressedSize = u32(view, offset + 24)
    const nameLength = u16(view, offset + 28)
    const extraLength = u16(view, offset + 30)
    const commentLength = u16(view, offset + 32)
    const internalAttrs = u16(view, offset + 36)
    const externalAttrs = u32(view, offset + 38)
    const localOffset = u32(view, offset + 42)
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      return readZipFallback(bytes)
    }
    if (flags & 0x1) throw new Error('Encrypted ZIP entries are not supported')
    const nameBytes = bytes.subarray(offset + 46, offset + 46 + nameLength)
    const centralExtra = bytes.subarray(offset + 46 + nameLength, offset + 46 + nameLength + extraLength)
    const comment = bytes.subarray(
      offset + 46 + nameLength + extraLength,
      offset + 46 + nameLength + extraLength + commentLength
    )
    if (u32(view, localOffset) !== 0x04034b50) throw new Error('Corrupt ZIP local header')
    const localNameLength = u16(view, localOffset + 26)
    const localExtraLength = u16(view, localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const localExtra = bytes.subarray(localOffset + 30 + localNameLength, dataStart)
    entries.push({
      name: textDecoder.decode(nameBytes),
      nameBytes,
      method,
      flags,
      dosTime,
      dosDate,
      crc32: crc,
      compressedSize,
      uncompressedSize,
      compressed: bytes.subarray(dataStart, dataStart + compressedSize),
      localExtra,
      centralExtra,
      comment,
      versionMadeBy,
      versionNeeded,
      internalAttrs,
      externalAttrs
    })
    offset += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

/** Decompress an entry's payload. */
export function inflateEntry(entry: ZipEntry): Uint8Array {
  if (entry.method === 0) return entry.compressed
  if (entry.method === 8) {
    return inflateSync(entry.compressed, { out: new Uint8Array(entry.uncompressedSize) })
  }
  throw new Error(`Unsupported ZIP compression method ${entry.method} for ${entry.name}`)
}

/** Serialize entries into a ZIP archive (no data descriptors, no ZIP64). */
export function writeZip(entries: ZipEntry[]): Uint8Array {
  let total = 22
  for (const entry of entries) {
    total += 30 + entry.nameBytes.length + entry.localExtra.length + entry.compressed.length
    total += 46 + entry.nameBytes.length + entry.centralExtra.length + entry.comment.length
  }
  if (total > 0xffffffff || entries.length > 0xfffe) throw new Error('Archive too large (ZIP64 is not supported)')
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  const localOffsets: number[] = []
  let offset = 0
  for (const entry of entries) {
    localOffsets.push(offset)
    const flags = entry.flags & ~0x0008
    view.setUint32(offset, 0x04034b50, true)
    view.setUint16(offset + 4, entry.versionNeeded, true)
    view.setUint16(offset + 6, flags, true)
    view.setUint16(offset + 8, entry.method, true)
    view.setUint16(offset + 10, entry.dosTime, true)
    view.setUint16(offset + 12, entry.dosDate, true)
    view.setUint32(offset + 14, entry.crc32, true)
    view.setUint32(offset + 18, entry.compressed.length, true)
    view.setUint32(offset + 22, entry.uncompressedSize, true)
    view.setUint16(offset + 26, entry.nameBytes.length, true)
    view.setUint16(offset + 28, entry.localExtra.length, true)
    offset += 30
    out.set(entry.nameBytes, offset)
    offset += entry.nameBytes.length
    out.set(entry.localExtra, offset)
    offset += entry.localExtra.length
    out.set(entry.compressed, offset)
    offset += entry.compressed.length
  }
  const centralStart = offset
  entries.forEach((entry, index) => {
    const flags = entry.flags & ~0x0008
    view.setUint32(offset, 0x02014b50, true)
    view.setUint16(offset + 4, entry.versionMadeBy, true)
    view.setUint16(offset + 6, entry.versionNeeded, true)
    view.setUint16(offset + 8, flags, true)
    view.setUint16(offset + 10, entry.method, true)
    view.setUint16(offset + 12, entry.dosTime, true)
    view.setUint16(offset + 14, entry.dosDate, true)
    view.setUint32(offset + 16, entry.crc32, true)
    view.setUint32(offset + 20, entry.compressed.length, true)
    view.setUint32(offset + 24, entry.uncompressedSize, true)
    view.setUint16(offset + 28, entry.nameBytes.length, true)
    view.setUint16(offset + 30, entry.centralExtra.length, true)
    view.setUint16(offset + 32, entry.comment.length, true)
    view.setUint16(offset + 34, 0, true)
    view.setUint16(offset + 36, entry.internalAttrs, true)
    view.setUint32(offset + 38, entry.externalAttrs, true)
    view.setUint32(offset + 42, localOffsets[index], true)
    offset += 46
    out.set(entry.nameBytes, offset)
    offset += entry.nameBytes.length
    out.set(entry.centralExtra, offset)
    offset += entry.centralExtra.length
    out.set(entry.comment, offset)
    offset += entry.comment.length
  })
  const centralSize = offset - centralStart
  view.setUint32(offset, 0x06054b50, true)
  view.setUint16(offset + 4, 0, true)
  view.setUint16(offset + 6, 0, true)
  view.setUint16(offset + 8, entries.length, true)
  view.setUint16(offset + 10, entries.length, true)
  view.setUint32(offset + 12, centralSize, true)
  view.setUint32(offset + 16, centralStart, true)
  view.setUint16(offset + 20, 0, true)
  return out
}
