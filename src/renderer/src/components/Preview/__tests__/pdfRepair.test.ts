import { PDFDocument, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'

import { repairPdfBytes } from '../pdfRepair'

const latin1 = new TextDecoder('latin1')
const encoder = new TextEncoder()

async function buildPdf(pageCount: number): Promise<Uint8Array> {
  const document = await PDFDocument.create()
  const font = await document.embedFont(StandardFonts.Helvetica)
  for (let index = 0; index < pageCount; index += 1) {
    const page = document.addPage([300, 400])
    page.drawText(`Page ${index + 1}`, { x: 40, y: 340, size: 18, font })
  }
  return await document.save({ useObjectStreams: false })
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}

async function pageCountOf(bytes: ArrayBuffer): Promise<number> {
  return (await PDFDocument.load(bytes)).getPageCount()
}

describe('repairPdfBytes', () => {
  it('rebuilds a PDF whose xref table and trailer are missing', async () => {
    const original = await buildPdf(3)
    const xrefAt = latin1.decode(original).lastIndexOf('\nxref')
    const withoutTrailer = concatBytes(original.subarray(0, xrefAt), encoder.encode('\n%%EOF\n'))

    const repaired = await repairPdfBytes(withoutTrailer)

    expect(repaired).not.toBeNull()
    expect(await pageCountOf(repaired!)).toBe(3)
  })

  it('recovers a download that was cut off in the middle of the last object', async () => {
    const original = await buildPdf(2)
    const xrefAt = latin1.decode(original).lastIndexOf('\nxref')
    // Keep everything up to a few bytes into the xref section, as an interrupted download would.
    const truncated = original.subarray(0, xrefAt + 4)

    const repaired = await repairPdfBytes(truncated)

    expect(repaired).not.toBeNull()
    expect(await pageCountOf(repaired!)).toBe(2)
  })

  it('strips junk bytes in front of the %PDF header', async () => {
    const original = await buildPdf(1)
    const prefixed = concatBytes(encoder.encode('HTTP/1.1 200 OK\r\n\r\n'), original)

    const repaired = await repairPdfBytes(prefixed.buffer as ArrayBuffer)

    expect(repaired).not.toBeNull()
    expect(await pageCountOf(repaired!)).toBe(1)
  })

  it('refuses to "repair" encrypted PDFs because pdf-lib cannot decrypt them', async () => {
    const original = latin1.decode(await buildPdf(1))
    const encrypted = original.replace(
      /trailer\s*<</,
      'trailer\n<<\n/Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O <00> /U <00> >>'
    )
    expect(encrypted).not.toBe(original)

    expect(await repairPdfBytes(Uint8Array.from(encrypted, (char) => char.charCodeAt(0)))).toBeNull()
  })

  it('returns null for data that is not a PDF at all', async () => {
    expect(await repairPdfBytes(encoder.encode('<html><body>Login required</body></html>'))).toBeNull()
  })
})
