import { strToU8, zipSync } from 'fflate'

import { DocxDocument } from '../document'
import { NS } from '../xml'

export const W_DECLS = [
  `xmlns:w="${NS.w}"`,
  `xmlns:r="${NS.r}"`,
  `xmlns:m="${NS.m}"`,
  `xmlns:mc="${NS.mc}"`,
  `xmlns:w14="${NS.w14}"`,
  `xmlns:wp="${NS.wp}"`,
  `xmlns:a="${NS.a}"`,
  `xmlns:pic="${NS.pic}"`
].join(' ')

export const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W_DECLS}>
<w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="21"/></w:rPr></w:rPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="MyTitle2"><w:name w:val="My Section"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>
<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/></w:style>
</w:styles>`

export interface DocxSpec {
  body: string
  /** Extra parts: name → xml. */
  parts?: Record<string, string>
  /** Extra document relationships: [id, type, target]. */
  rels?: Array<[string, string, string]>
  /** Extra content-type overrides: partName → type. */
  overrides?: Record<string, string>
  styles?: string | null
  settings?: string | null
  rootAttrs?: string
}

export function documentXml(body: string, rootAttrs = ''): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W_DECLS} mc:Ignorable="w14"${rootAttrs ? ` ${rootAttrs}` : ''}><w:body>${body}</w:body></w:document>`
}

export function buildDocx(spec: DocxSpec): Uint8Array {
  const overrides: Record<string, string> = {
    '/word/document.xml': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
    ...spec.overrides
  }
  const rels: Array<[string, string, string]> = [...(spec.rels ?? [])]
  const files: Record<string, Uint8Array> = {}
  if (spec.styles !== null) {
    overrides['/word/styles.xml'] = 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml'
    rels.push(['rIdStyles', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles', 'styles.xml'])
    files['word/styles.xml'] = strToU8(spec.styles ?? STYLES_XML)
  }
  if (spec.settings !== null) {
    overrides['/word/settings.xml'] = 'application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml'
    rels.push([
      'rIdSettings',
      'http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings',
      'settings.xml'
    ])
    files['word/settings.xml'] = strToU8(
      spec.settings ??
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings ${W_DECLS}><w:zoom w:percent="100"/></w:settings>`
    )
  }
  for (const [name, xml] of Object.entries(spec.parts ?? {})) files[name] = strToU8(xml)
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${Object.entries(
    overrides
  )
    .map(([name, type]) => `<Override PartName="${name}" ContentType="${type}"/>`)
    .join('')}</Types>`
  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels
    .map(
      ([id, type, target]) =>
        `<Relationship Id="${id}" Type="${type}" Target="${target}"${type.endsWith('/hyperlink') ? ' TargetMode="External"' : ''}/>`
    )
    .join('')}</Relationships>`
  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`
    ),
    'word/document.xml': strToU8(documentXml(spec.body, spec.rootAttrs)),
    'word/_rels/document.xml.rels': strToU8(docRels),
    ...files
  })
}

export function openSpec(spec: DocxSpec | string): DocxDocument {
  return DocxDocument.open(buildDocx(typeof spec === 'string' ? { body: spec } : spec))
}

/** Save and reopen (round trip through bytes). */
export function reopen(doc: DocxDocument): DocxDocument {
  return DocxDocument.open(doc.save())
}

export function p(content: string, paraId?: string, pPr = ''): string {
  return `<w:p${paraId ? ` w14:paraId="${paraId}"` : ''}>${pPr}${content}</w:p>`
}

export function r(text: string, rPr = ''): string {
  return `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`
}

export function mainXml(doc: DocxDocument): string {
  return doc.pkg.getText(doc.mainPart)
}

export const SECT =
  '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr>'
