import { Buffer } from 'node:buffer'

import pako from 'pako'
import { describe, expect, it } from 'vitest'

import {
  applyDiagramOperations,
  extractDiagramXML,
  extractSvgFromExport,
  isMxCellXmlComplete,
  isRealDiagram,
  validateAndFixXml,
  wrapWithMxFile
} from '../drawioUtils'

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

function buildXmlSvgExport(mxGraphModel: string) {
  const compressed = pako.deflate(encodeURIComponent(mxGraphModel), { windowBits: -15 })
  const innerMxfile = `<mxfile><diagram name="Page-1" id="page-1">${toBase64(compressed)}</diagram></mxfile>`
  const escaped = innerMxfile.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" content="${escaped}"><rect width="10" height="10"/></svg>`
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf-8').toString('base64')}`
}

describe('drawioUtils', () => {
  it('detects complete and truncated mxCell xml', () => {
    expect(
      isMxCellXmlComplete(
        '<mxCell id="2" value="A" vertex="1" parent="1"><mxGeometry x="0" y="0" width="120" height="60" as="geometry"/></mxCell>'
      )
    ).toBe(true)
    expect(isMxCellXmlComplete('<mxCell id="2" value="A" vertex="1" parent="1">')).toBe(false)
    expect(isMxCellXmlComplete('')).toBe(false)
  })

  it('wraps bare mxCell content into mxfile structure', () => {
    const wrapped = wrapWithMxFile(
      '<mxCell id="2" value="A" vertex="1" parent="1"><mxGeometry x="0" y="0" width="120" height="60" as="geometry"/></mxCell>'
    )
    expect(wrapped).toContain('<mxfile>')
    expect(wrapped).toContain('<mxGraphModel>')
    expect(wrapped).toContain('<mxCell id="0"/>')
    expect(wrapped).toContain('<mxCell id="2" value="A"')
  })

  it('strips trailing wrapper tags when wrapping mxCell content', () => {
    const wrapped = wrapWithMxFile(
      '<mxCell id="2" value="A" vertex="1" parent="1"><mxGeometry x="0" y="0" width="120" height="60" as="geometry"/></mxCell></anthropic:thinking>'
    )

    expect(wrapped).toContain('<mxCell id="2" value="A"')
    expect(wrapped).not.toContain('</anthropic:thinking>')
  })

  it('rebuilds a closed mxfile when additional mxCell fragments were appended afterwards', () => {
    const brokenDraft = [
      '<mxfile host="app.diagrams.net" modified="2026-04-24T00:00:00.000Z" agent="EasyIdea" version="24.7.17">',
      '  <diagram id="method-framework" name="Page-1">',
      '    <mxGraphModel dx="1600" dy="900">',
      '      <root>',
      '        <mxCell id="0"/>',
      '        <mxCell id="1" parent="0"/>',
      '        <mxCell id="title" value="Framework" vertex="1" parent="1"><mxGeometry x="0" y="0" width="120" height="40" as="geometry"/></mxCell>',
      '      </root>',
      '    </mxGraphModel>',
      '  </diagram>',
      '</mxfile>',
      '        <mxCell id="tail" value="Recovered" vertex="1" parent="1"><mxGeometry x="0" y="60" width="120" height="40" as="geometry"/></mxCell>',
      '      </root>',
      '    </mxGraphModel>',
      '  </diagram>',
      '</mxfile>'
    ].join('\n')

    const recovered = wrapWithMxFile(brokenDraft)

    expect(recovered).toContain('id="title"')
    expect(recovered).toContain('id="tail"')
    expect(recovered.match(/<\/mxfile>/g)).toHaveLength(1)
    expect(validateAndFixXml(recovered).valid).toBe(true)
  })

  it('extracts diagram xml and svg from xmlsvg export payload', () => {
    const model =
      '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="2" value="A" vertex="1" parent="1"><mxGeometry x="0" y="0" width="120" height="60" as="geometry"/></mxCell></root></mxGraphModel>'
    const payload = buildXmlSvgExport(model)

    const extractedModel = extractDiagramXML(payload)
    const extractedSvg = extractSvgFromExport(payload)

    expect(extractedModel).toContain('<mxGraphModel>')
    expect(extractedModel).toContain('value="A"')
    expect(extractedSvg).toContain('<svg')
    expect(extractedSvg).toContain('<rect')
  })

  it('applies update add and delete operations by cell id', () => {
    const xml = wrapWithMxFile(
      [
        '<mxCell id="2" value="A" vertex="1" parent="1"><mxGeometry x="0" y="0" width="120" height="60" as="geometry"/></mxCell>',
        '<mxCell id="3" value="B" vertex="1" parent="1"><mxGeometry x="160" y="0" width="120" height="60" as="geometry"/></mxCell>',
        '<mxCell id="4" edge="1" parent="1" source="2" target="3"><mxGeometry relative="1" as="geometry"/></mxCell>'
      ].join('')
    )

    const updated = applyDiagramOperations(xml, [
      {
        operation: 'update',
        cell_id: '2',
        new_xml:
          '<mxCell id="2" value="A2" vertex="1" parent="1"><mxGeometry x="10" y="10" width="120" height="60" as="geometry"/></mxCell>'
      },
      {
        operation: 'add',
        cell_id: '5',
        new_xml:
          '<mxCell id="5" value="C" vertex="1" parent="1"><mxGeometry x="320" y="0" width="120" height="60" as="geometry"/></mxCell>'
      }
    ])

    expect(updated.errors).toHaveLength(0)
    expect(updated.result).toContain('value="A2"')
    expect(updated.result).toContain('id="5"')

    const deleted = applyDiagramOperations(updated.result, [{ operation: 'delete', cell_id: '3' }])
    expect(deleted.errors).toHaveLength(0)
    expect(deleted.result).not.toContain('id="3"')
    expect(deleted.result).not.toContain('id="4"')
  })

  it('auto-fixes duplicate attributes, stray entities, and wrapper tags', () => {
    const brokenXml =
      '<mxCell id="2" value="A & B" vertex="1" vertex="1" parent="1"><mxGeometry x="0" y="0" width="120" height="60" as="geometry"/></mxCell></wrapper>'

    const validation = validateAndFixXml(brokenXml)

    expect(validation.valid).toBe(true)
    expect(validation.fixed).toContain('value="A &amp; B"')
    expect(validation.fixed).toContain('vertex="1"')
    expect(validation.fixed).not.toContain('</wrapper>')
    expect(validation.fixes.length).toBeGreaterThan(0)
  })

  it('accepts large diagrams whose bulk is embedded image data but rejects huge structural XML', () => {
    // 混合画布：单张内嵌插画的 data URI 可达数百 KB，总体积超 1MB 也必须能通过校验
    const hugeImageData = `data:image/svg+xml,${'%3Csvg%3E'.repeat(200_000)}`
    const withImage =
      '<mxfile><diagram id="p1" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>' +
      `<mxCell id="img" vertex="1" parent="1" style="shape=image;imageAspect=1;image=${hugeImageData};">` +
      '<mxGeometry x="0" y="0" width="100" height="80" as="geometry"/></mxCell>' +
      '</root></mxGraphModel></diagram></mxfile>'
    expect(withImage.length).toBeGreaterThan(1_000_000)
    expect(validateAndFixXml(withImage).valid).toBe(true)

    // 结构本身超大（去掉图片负载后仍超限）才是真正的异常输入
    const hugeStructural =
      '<mxfile><diagram id="p1" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>' +
      Array.from(
        { length: 12_000 },
        (_, index) =>
          `<mxCell id="n${index}" vertex="1" parent="1" style="rounded=1;"><mxGeometry x="0" y="0" width="100" height="40" as="geometry"/></mxCell>`
      ).join('') +
      '</root></mxGraphModel></diagram></mxfile>'
    expect(hugeStructural.length).toBeGreaterThan(1_000_000)
    const result = validateAndFixXml(hugeStructural)
    expect(result.valid).toBe(false)
    expect(result.error).toContain('unexpectedly large')
  })

  it('reports a hard validation error for unrecoverable malformed XML', () => {
    const brokenXml = '<mxCell id="2" value="Broken'

    const validation = validateAndFixXml(brokenXml)

    expect(validation.valid).toBe(false)
    expect(validation.error).toBeTruthy()
  })

  it('detects real diagrams while ignoring empty templates', () => {
    expect(isRealDiagram(wrapWithMxFile(''))).toBe(false)
    expect(
      isRealDiagram(
        wrapWithMxFile(
          [
            '<mxCell id="2" value="A" vertex="1" parent="1"><mxGeometry x="0" y="0" width="120" height="60" as="geometry"/></mxCell>',
            '<mxCell id="3" value="B" vertex="1" parent="1"><mxGeometry x="180" y="0" width="120" height="60" as="geometry"/></mxCell>',
            '<mxCell id="4" edge="1" parent="1" source="2" target="3"><mxGeometry relative="1" as="geometry"/></mxCell>'
          ].join('')
        )
      )
    ).toBe(true)
  })
})
