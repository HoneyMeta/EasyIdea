import { PDFDocument } from 'pdf-lib'

const PDF_HEADER = '%PDF-'
const HEADER_SCAN_BYTES = 1024
const TRAILER_SCAN_BYTES = 2048
const COMPLETE_TRAILER_PATTERN = /startxref\s+\d+\s+%%EOF/
const latin1 = new TextDecoder('latin1')

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

/**
 * Best-effort structural repair for PDFs that PDFium refuses to open but lenient readers (WPS,
 * MuPDF, qpdf) still display: missing/broken xref + trailer, a truncated tail (interrupted
 * download) or junk before the header. Pages are copied into a fresh document with a clean xref.
 *
 * Returns null when nothing usable can be recovered, and always for encrypted files: pdf-lib cannot
 * decrypt, so a "repaired" copy of an encrypted PDF would render as blank pages.
 */
export async function repairPdfBytes(input: ArrayBuffer | Uint8Array): Promise<ArrayBuffer | null> {
  try {
    let bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
    const headerAt = latin1.decode(bytes.subarray(0, HEADER_SCAN_BYTES)).indexOf(PDF_HEADER)
    if (headerAt > 0) {
      bytes = bytes.subarray(headerAt)
    }

    const tail = latin1.decode(bytes.subarray(Math.max(0, bytes.length - TRAILER_SCAN_BYTES)))
    if (!COMPLETE_TRAILER_PATTERN.test(tail)) {
      // Truncated file: drop the half-written last object so the lenient parser can rebuild the xref.
      const lastEndobj = latin1.decode(bytes).lastIndexOf('endobj')
      if (lastEndobj > 0) {
        bytes = bytes.subarray(0, lastEndobj + 'endobj'.length)
      }
    }

    const source = await PDFDocument.load(bytes, {
      ignoreEncryption: true,
      throwOnInvalidObject: false,
      updateMetadata: false
    })
    if (source.isEncrypted || source.getPageCount() === 0) {
      return null
    }

    const repaired = await PDFDocument.create({ updateMetadata: false })
    const pages = await repaired.copyPages(source, source.getPageIndices())
    pages.forEach((page) => repaired.addPage(page))
    return toArrayBuffer(await repaired.save({ useObjectStreams: false }))
  } catch {
    return null
  }
}
