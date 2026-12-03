/**
 * Real-document corpus test. Runs only when DOCX_CORPUS_DIR points to a folder of .docx files.
 * Never prints document text — only counts and timings.
 *
 *   DOCX_CORPUS_DIR=C:/path/to/corpus npx vitest run --project shared packages/shared/docx-engine/__tests__/corpus.test.ts
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addComment, listComments } from '../comments'
import { DocxDocument } from '../document'
import { applyParagraphEdit } from '../editor/apply'
import { type EditorBlock, getEditorModel } from '../editor/model'
import { insertImage } from '../images'
import { computeLayout } from '../layout'
import {
  acceptAllRevisions,
  acceptRevision,
  listRevisions,
  rejectAllRevisions,
  resolveAllRevisions,
  resolveRevisionsByKey,
  restoreParagraphs
} from '../revisions'
import { getHeaderFooter, setHeaderFooter } from '../sections'
import { getPlainText, getStructure } from '../structure'
import { insertTable } from '../tables'
import { replaceParagraphText } from '../text'
import { newIssues, validateDocx } from '../validate'
import { canonicalXml } from '../xml'
import { readZip } from '../zip'

const corpusDir = process.env.DOCX_CORPUS_DIR
const files =
  corpusDir && fs.existsSync(corpusDir) ? fs.readdirSync(corpusDir).filter((name) => /\.docx$/i.test(name)) : []
const tracked = { author: 'EasyIdea AI', date: '2026-01-01T00:00:00Z' }
const PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0)
)

const PY_COUNT = `
import sys, zipfile, re
import xml.etree.ElementTree as ET
W='{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
z=zipfile.ZipFile(sys.argv[1])
rels=z.read('_rels/.rels').decode('utf-8')
m=re.search(r'Target="/?([^"]+)"[^>]*Type="[^"]*/officeDocument"|Type="[^"]*/officeDocument"[^>]*Target="/?([^"]+)"', rels)
name=(m.group(1) or m.group(2)) if m else 'word/document.xml'
root=ET.fromstring(z.read(name))
body=root.find(W+'body')
count=0
def walk(c):
    global count
    for ch in c:
        t=ch.tag
        if t==W+'p': count+=1
        elif t==W+'tbl':
            for tr in rows(ch):
                for tc in cells(tr): walk(tc)
        elif t==W+'sdt':
            sc=ch.find(W+'sdtContent')
            if sc is not None: walk(sc)
        elif t==W+'customXml': walk(ch)
def rows(tbl):
    for ch in tbl:
        if ch.tag==W+'tr': yield ch
        elif ch.tag==W+'sdt':
            sc=ch.find(W+'sdtContent')
            if sc is not None: yield from rows(sc)
        elif ch.tag==W+'customXml': yield from rows(ch)
def cells(tr):
    for ch in tr:
        if ch.tag==W+'tc': yield ch
        elif ch.tag==W+'sdt':
            sc=ch.find(W+'sdtContent')
            if sc is not None: yield from cells(sc)
        elif ch.tag==W+'customXml': yield from cells(ch)
walk(body)
print(count)
`

function pythonParagraphCount(file: string): number | null {
  const result = spawnSync('python', ['-I', '-c', PY_COUNT, file], { encoding: 'utf8', timeout: 60000 })
  if (result.status !== 0) return null
  const value = Number(result.stdout.trim())
  return Number.isFinite(value) ? value : null
}

function countRevisionsRaw(doc: DocxDocument): number {
  let count = 0
  for (const story of doc.stories()) {
    const text = doc.pkg.getText(story.part)
    count += (
      text.match(/<w:(ins|del|moveFrom|moveTo)\b(?!Text|InstrText)[^>]*>|<w:(ins|del|moveFrom|moveTo)\b[^>]*\/>/g) ?? []
    ).length
    count += (
      text.match(
        /<w:(rPrChange|pPrChange|sectPrChange|tblPrChange|tblPrExChange|trPrChange|tcPrChange|tblGridChange|numberingChange|cellIns|cellDel|cellMerge)\b/g
      ) ?? []
    ).length
  }
  return count
}

function textOf(doc: DocxDocument, index: number): string {
  const entry = doc.resolveParagraph({ index })
  return computeLayout(entry.el, entry.fieldsIn).text
}

interface Row {
  file: string
  mb: string
  openMs: number
  structureMs: number
  paragraphs: number
  pyParagraphs: number | string
  tables: number
  equations: number
  comments: number
  revisions: number
  editsMs: number
  newErrors: number
}

const rows: Row[] = []

describe.skipIf(files.length === 0)('docx corpus', () => {
  for (const file of files) {
    it(`round-trips and edits ${file}`, () => {
      const full = path.join(corpusDir as string, file)
      const bytes = new Uint8Array(fs.readFileSync(full))
      const t0 = performance.now()
      const doc = DocxDocument.open(bytes)
      const t1 = performance.now()
      const structure = getStructure(doc)
      const t2 = performance.now()
      const plain = getPlainText(doc, { includeNotes: true, includeHeadersFooters: true })
      expect(plain.paragraphs.length).toBeGreaterThan(0)

      // --- no-op save: identical parts (compressed bytes too) and canonical document.xml
      const saved = doc.save()
      expect(Buffer.from(saved).equals(Buffer.from(bytes))).toBe(true)
      const originalEntries = readZip(bytes)
      const savedEntries = readZip(saved)
      expect(savedEntries.map((entry) => entry.name)).toEqual(originalEntries.map((entry) => entry.name))
      savedEntries.forEach((entry, i) => {
        expect(entry.crc32).toBe(originalEntries[i].crc32)
        expect(Buffer.from(entry.compressed).equals(Buffer.from(originalEntries[i].compressed))).toBe(true)
      })
      const rawMain = doc.pkg.getText(doc.mainPart)
      const fresh = DocxDocument.open(bytes)
      fresh.pkg.getXml(fresh.mainPart)
      fresh.pkg.markDirty(fresh.mainPart)
      const reserialized = DocxDocument.open(fresh.save()).pkg.getText(fresh.mainPart)
      expect(canonicalXml(reserialized)).toBe(canonicalXml(rawMain))

      // --- listings vs raw counts
      const comments = listComments(doc)
      const rawComments = (() => {
        const story = doc.stories().find((s) => s.kind === 'comments')
        return story ? (doc.pkg.getText(story.part).match(/<w:comment\b/g) ?? []).length : 0
      })()
      expect(comments.length).toBe(rawComments)
      const anchored = comments.filter((comment) => comment.anchor)
      expect(anchored.length).toBeGreaterThanOrEqual(Math.floor(comments.length * 0.9))
      const revisions = listRevisions(doc)
      const rawRevisionCount = countRevisionsRaw(doc)
      expect(revisions.length).toBe(rawRevisionCount)

      // --- independent paragraph count
      const pyCount = pythonParagraphCount(full)
      if (pyCount !== null) expect(structure.paragraphCount).toBe(pyCount)

      // --- edits
      const baseline = validateDocx(doc)
      const t3 = performance.now()
      const work = DocxDocument.open(bytes)
      const struct = getStructure(work, { includeComments: false, includeRevisions: false, includeImages: false })
      const bodyCandidates = struct.paragraphs.filter((para) => para.text.length > 20 && !para.cell)
      const candidates = bodyCandidates.length
        ? bodyCandidates
        : struct.paragraphs.filter((para) => para.text.length > 20)
      const plainCandidates = candidates.filter((para) => para.fields.length === 0 && !para.hasMath && !para.hasObjects)
      const fieldCandidates = candidates.filter(
        (para) => para.fields.length > 0 && para.fields.every((f) => f.result.length > 0)
      )
      const expectations: Array<{ index: number; text: string }> = []
      const edit = (index: number, newText: string, options = {}) => {
        replaceParagraphText(work, { index }, newText, options)
        expectations.push({ index, text: newText })
      }
      for (const para of plainCandidates.slice(0, 3)) {
        const words = para.text.split(' ')
        const mid = Math.floor(words.length / 2)
        const changed = [...words.slice(0, mid), 'EDITED', ...words.slice(mid + 1)].join(' ')
        edit(para.paragraphIndex, `${changed} (rev)`)
      }
      for (const para of fieldCandidates.slice(0, 2)) {
        // keep the fields (citations etc.) and change the surrounding text
        edit(para.paragraphIndex, `Note: ${para.text} [checked]`)
      }
      const trackedTarget = plainCandidates[3] ?? candidates[candidates.length - 1]
      if (trackedTarget && !expectations.some((e) => e.index === trackedTarget.paragraphIndex)) {
        const newText = `${trackedTarget.text.slice(0, Math.floor(trackedTarget.text.length / 2))} TRACKED INSERT ${trackedTarget.text.slice(Math.floor(trackedTarget.text.length / 2) + 3)}`
        try {
          edit(trackedTarget.paragraphIndex, newText, { tracked })
        } catch (error) {
          // protected constructs may legitimately refuse this synthetic edit
          expect((error as { code?: string }).code).toMatch(/protected/)
        }
      }
      const commentTarget = candidates[0]
      if (commentTarget) {
        addComment(work, {
          anchor: {
            paragraph: { index: commentTarget.paragraphIndex },
            start: 0,
            end: Math.min(10, commentTarget.text.length)
          },
          text: 'corpus test comment',
          author: 'EasyIdea AI'
        })
      }
      const sectionCount = work.index().sections.length
      if (sectionCount > 0) {
        setHeaderFooter(work, { kind: 'header', variant: 'default', sectionIndexes: [0], text: 'Corpus header {PAGE}' })
      }
      const anchorPara =
        bodyCandidates[0]?.paragraphIndex ?? struct.paragraphs.find((para) => !para.cell)?.paragraphIndex ?? 0
      insertTable(work, {
        after: { index: anchorPara },
        rows: 2,
        cols: 2,
        data: [
          ['a', 'b'],
          ['c', 'd']
        ]
      })
      insertImage(work, { data: PNG, after: { index: anchorPara } })
      const editsSaved = work.save()
      if (process.env.DOCX_CORPUS_OUT) {
        fs.mkdirSync(process.env.DOCX_CORPUS_OUT, { recursive: true })
        fs.writeFileSync(path.join(process.env.DOCX_CORPUS_OUT, file.replace(/\.docx$/i, '.edited.docx')), editsSaved)
      }
      const t4 = performance.now()

      const reopened = DocxDocument.open(editsSaved)
      const issues = newIssues(baseline, validateDocx(reopened)).filter((issue) => issue.level === 'error')
      expect(issues).toEqual([])
      const reStruct = getStructure(reopened, { includeComments: false, includeRevisions: false, includeImages: false })
      // inserted table (2x2 = 4 paragraphs) and image paragraph shift later indices by 5
      for (const expectation of expectations) {
        const shift = expectation.index > anchorPara ? 5 : 0
        expect(textOf(reopened, expectation.index + shift)).toBe(expectation.text)
      }
      expect(reStruct.paragraphCount).toBe(struct.paragraphCount + 5)
      if (commentTarget)
        expect(listComments(reopened).some((comment) => comment.text === 'corpus test comment')).toBe(true)
      if (sectionCount > 0) expect(getHeaderFooter(reopened, 0, 'header', 'default').text).toContain('Corpus header 1')

      // accept-all / reject-all on fresh copies
      const acceptDoc = DocxDocument.open(editsSaved)
      acceptAllRevisions(acceptDoc)
      expect(listRevisions(acceptDoc)).toEqual([])
      const accepted = DocxDocument.open(acceptDoc.save())
      expect(newIssues(baseline, validateDocx(accepted)).filter((issue) => issue.level === 'error')).toEqual([])
      const rejectDoc = DocxDocument.open(bytes)
      rejectAllRevisions(rejectDoc)
      expect(listRevisions(rejectDoc)).toEqual([])
      const rejected = DocxDocument.open(rejectDoc.save())
      expect(newIssues(baseline, validateDocx(rejected)).filter((issue) => issue.level === 'error')).toEqual([])

      rows.push({
        file,
        mb: (bytes.length / 1048576).toFixed(1),
        openMs: Math.round(t1 - t0),
        structureMs: Math.round(t2 - t1),
        paragraphs: structure.paragraphCount,
        pyParagraphs: pyCount ?? 'n/a',
        tables: structure.tables.length,
        equations: structure.equations.length,
        comments: comments.length,
        revisions: revisions.length,
        editsMs: Math.round(t4 - t3),
        newErrors: issues.length
      })
      expect(t2 - t0).toBeLessThan(4000)
    }, 120000)
  }

  for (const file of files) {
    it(`editor bridge round-trips every paragraph of ${file}`, () => {
      const bytes = new Uint8Array(fs.readFileSync(path.join(corpusDir as string, file)))
      const doc = DocxDocument.open(bytes)
      const t0 = performance.now()
      const model = getEditorModel(doc)
      const t1 = performance.now()
      const paragraphs: Array<Extract<EditorBlock, { type: 'paragraph' }>> = []
      const walk = (blocks: EditorBlock[]) => {
        for (const block of blocks) {
          if (block.type === 'paragraph') paragraphs.push(block)
          else if (block.type === 'table') for (const row of block.rows) for (const cell of row.cells) walk(cell.blocks)
        }
      }
      walk(model.blocks)
      expect(paragraphs.length).toBe(doc.index().paragraphs.length)
      let failures = 0
      for (const block of paragraphs) {
        const entry = doc.resolveParagraph({ index: block.paragraphIndex })
        doc.ensureParaId(entry)
        const before = canonicalXml(entry.el)
        applyParagraphEdit(doc, { index: block.paragraphIndex }, block.items)
        if (canonicalXml(entry.el) !== before) failures++
      }
      expect(failures).toBe(0)
      console.log(`${file}: editor model ${Math.round(t1 - t0)} ms, ${paragraphs.length} paragraphs round-tripped`)
    }, 120000)
  }

  it('reports', () => {
    console.table(rows)
  })
})

const PY_TRACKED = String.raw`
import sys, json, zipfile, re, unicodedata
import xml.etree.ElementTree as ET
W='{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
M='{http://schemas.openxmlformats.org/officeDocument/2006/math}'
MC='{http://schemas.openxmlformats.org/markup-compatibility/2006}'
z=zipfile.ZipFile(sys.argv[1])
rels=z.read('_rels/.rels').decode('utf-8')
m=re.search(r'Target="/?([^"]+)"[^>]*Type="[^"]*/officeDocument"|Type="[^"]*/officeDocument"[^>]*Target="/?([^"]+)"', rels)
name=(m.group(1) or m.group(2)) if m else 'word/document.xml'
body=ET.fromstring(z.read(name)).find(W+'body')
SKIP={W+'drawing',W+'pict',W+'object',MC+'AlternateContent',W+'instrText',W+'delInstrText',W+'txbxContent',W+'pPr',W+'rPr',W+'sectPr'}
final=[]; original=[]
def walk(el, deleted, inserted):
    for ch in el:
        t=ch.tag
        if t in SKIP: continue
        d=deleted or t in (W+'del',W+'moveFrom')
        i=inserted or t in (W+'ins',W+'moveTo')
        if t in (W+'t',M+'t'):
            if not d: final.append(ch.text or '')
            if not i: original.append(ch.text or '')
        elif t==W+'delText':
            original.append(ch.text or '')
        walk(ch,d,i)
walk(body,False,False)
keep=lambda s: ''.join(c for c in s if unicodedata.category(c)[0] in 'LN')
print(json.dumps({'final':keep(''.join(final)),'original':keep(''.join(original))}))
`

function pythonTrackedText(file: string): { final: string; original: string } | null {
  const result = spawnSync('python', ['-I', '-c', PY_TRACKED, file], { encoding: 'utf8', timeout: 60000 })
  if (result.status !== 0) return null
  return JSON.parse(result.stdout)
}

const lettersOnly = (value: string) => [...value].filter((ch) => /[\p{L}\p{N}]/u.test(ch)).join('')

describe.skipIf(files.length === 0)('docx corpus: real tracked changes', () => {
  for (const file of files) {
    it(`accept/reject on ${file}`, () => {
      const full = path.join(corpusDir as string, file)
      const bytes = new Uint8Array(fs.readFileSync(full))
      const doc = DocxDocument.open(bytes)
      const revisions = listRevisions(doc)
      if (revisions.length === 0) return
      expect(revisions.length).toBe(countRevisionsRaw(doc))
      const baseline = validateDocx(doc)
      const expectedText = pythonTrackedText(full)

      // visible text before accepting = the "final" text (inserted kept, deleted removed)
      if (expectedText) expect(lettersOnly(getPlainText(doc).text)).toBe(expectedText.final)

      const accepted = DocxDocument.open(bytes)
      acceptAllRevisions(accepted)
      const acceptedReopened = DocxDocument.open(accepted.save())
      expect(countRevisionsRaw(acceptedReopened)).toBe(0)
      expect(newIssues(baseline, validateDocx(acceptedReopened)).filter((issue) => issue.level === 'error')).toEqual([])
      if (expectedText) expect(lettersOnly(getPlainText(acceptedReopened).text)).toBe(expectedText.final)

      const rejected = DocxDocument.open(bytes)
      rejectAllRevisions(rejected)
      const rejectedReopened = DocxDocument.open(rejected.save())
      expect(countRevisionsRaw(rejectedReopened)).toBe(0)
      expect(newIssues(baseline, validateDocx(rejectedReopened)).filter((issue) => issue.level === 'error')).toEqual([])
      if (expectedText) expect(lettersOnly(getPlainText(rejectedReopened).text)).toBe(expectedText.original)

      // individual revisions by key (w:id may be shared): accept the first, reject the second
      const single = DocxDocument.open(bytes)
      const runLevel = listRevisions(single).filter((rev) => rev.type === 'insertion' || rev.type === 'deletion')
      if (runLevel.length >= 2) {
        const before = listRevisions(single).length
        const [first, second] = runLevel
        resolveRevisionsByKey(single, [first.revisionKey], true)
        resolveRevisionsByKey(single, [second.revisionKey], false)
        expect(listRevisions(single).length).toBe(before - 2)
        const remainingKeys = new Set(listRevisions(single).map((rev) => rev.revisionKey))
        expect(remainingKeys.has(first.revisionKey) || remainingKeys.has(second.revisionKey)).toBe(false)
        const duplicated = runLevel.find((rev) => runLevel.filter((other) => other.id === rev.id).length > 1)
        if (duplicated)
          expect(() => acceptRevision(DocxDocument.open(bytes), duplicated.id)).toThrow(/resolve by revisionKey/)
        const reopened = DocxDocument.open(single.save())
        expect(newIssues(baseline, validateDocx(reopened)).filter((issue) => issue.level === 'error')).toEqual([])
      }

      // undo: accept-all / reject-all then restore gives the exact previous XML of every story
      for (const accept of [true, false]) {
        const undoDoc = DocxDocument.open(bytes)
        const parts = undoDoc.stories().map((story) => story.part)
        const canonical = () => parts.map((part) => canonicalXml(undoDoc.pkg.getXml(part)))
        const beforeXml = canonical()
        const result = resolveAllRevisions(undoDoc, accept)
        expect(countRevisionsRaw(undoDoc)).toBe(0)
        restoreParagraphs(undoDoc, result.snapshot)
        expect(canonical()).toEqual(beforeXml)
      }
      const types = new Map<string, number>()
      for (const rev of revisions) types.set(rev.type, (types.get(rev.type) ?? 0) + 1)
      console.log(`${file}: ${revisions.length} revisions ${JSON.stringify(Object.fromEntries(types))}`)
    }, 120000)
  }
})
