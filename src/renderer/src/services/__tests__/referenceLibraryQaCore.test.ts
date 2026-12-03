import type { PdfSemanticBlockRecord } from '@renderer/components/Preview/pdfPreviewTypes'
import { describe, expect, it } from 'vitest'

import {
  assignAuthorYearKeys,
  buildAuthorYearKey,
  buildPassages,
  buildReferenceChunks,
  mapGroundedAnswer,
  scoreChunksBm25,
  selectTopChunks,
  splitAnswerSentences,
  tokenizeForRetrieval
} from '../referenceLibraryQaCore'

function block(id: string, pageNumber: number, text: string, label = 'text', order = 0): PdfSemanticBlockRecord {
  return { id, pageNumber, label, labelDisplayName: label, order, text, markdown: text, rects: [] }
}

const LONG = 'The proposed transformer encoder improves sonar target classification accuracy considerably.'

describe('tokenizeForRetrieval', () => {
  it('drops English stopwords and splits Chinese into bigrams', () => {
    expect(tokenizeForRetrieval('The accuracy of the model')).toEqual(['accuracy', 'model'])
    expect(tokenizeForRetrieval('水声目标')).toEqual(['水声', '声目', '目标'])
    expect(tokenizeForRetrieval('用 CNN 识别')).toEqual(['用', 'cnn', '识别'])
  })
})

describe('buildReferenceChunks', () => {
  it('merges same-page paragraphs, keeps section titles and stops at the bibliography', () => {
    const chunks = buildReferenceChunks('ref1', [
      block('b0', 1, 'Introduction', 'paragraph_title', 0),
      block('b1', 1, LONG, 'text', 1),
      block('b2', 1, LONG, 'text', 2),
      block('b3', 2, LONG, 'text', 0),
      block('img', 2, 'Figure image', 'image', 1),
      block('b4', 3, 'References', 'paragraph_title', 0),
      block('b5', 3, 'Smith J. Some cited paper about sonar transformer accuracy. 2020.', 'text', 1)
    ])
    expect(chunks).toHaveLength(2)
    expect(chunks[0]).toMatchObject({
      chunkId: 'ref1:b1',
      pageNumber: 1,
      blockIds: ['b1', 'b2'],
      sectionTitle: 'Introduction'
    })
    expect(chunks[1]).toMatchObject({ pageNumber: 2, blockIds: ['b3'] })
    expect(chunks.some((chunk) => chunk.blockIds.includes('b5'))).toBe(false)
  })

  it('splits when the chunk would exceed maxChars and skips tiny fragments', () => {
    const chunks = buildReferenceChunks(
      'ref1',
      [
        block('a', 1, `${LONG} ${LONG}`, 'text', 0),
        block('tiny', 1, '12', 'text', 1),
        block('b', 1, `${LONG} ${LONG}`, 'text', 2)
      ],
      { maxChars: 200 }
    )
    expect(chunks.map((chunk) => chunk.blockIds)).toEqual([['a'], ['b']])
  })
})

describe('scoreChunksBm25 / selectTopChunks', () => {
  const chunks = [
    {
      chunkId: 'r1:a',
      referenceId: 'r1',
      pageNumber: 1,
      blockIds: ['a'],
      text: 'sonar classification with transformers'
    },
    { chunkId: 'r1:b', referenceId: 'r1', pageNumber: 2, blockIds: ['b'], text: 'dataset collection in shallow water' },
    {
      chunkId: 'r2:c',
      referenceId: 'r2',
      pageNumber: 5,
      blockIds: ['c'],
      text: 'transformer sonar sonar classification accuracy'
    }
  ]

  it('ranks chunks with more query terms first and drops non-matching ones', () => {
    const scored = scoreChunksBm25('sonar transformer accuracy', chunks)
    expect(scored.map((item) => item.chunk.chunkId)).toEqual(['r2:c', 'r1:a'])
    expect(scored[0].score).toBeGreaterThan(scored[1].score)
  })

  it('limits passages per reference', () => {
    const scored = chunks.map((chunk, index) => ({ chunk, score: 10 - index }))
    expect(selectTopChunks(scored, { topK: 3, perReferenceLimit: 1 }).map((item) => item.chunk.chunkId)).toEqual([
      'r1:a',
      'r2:c'
    ])
  })
})

describe('author-year keys', () => {
  it('formats one, two and many authors, and Chinese names', () => {
    expect(buildAuthorYearKey({ id: '1', authorsJson: '["John Smith"]', year: '2021' })).toBe('Smith 2021')
    expect(buildAuthorYearKey({ id: '1', authorsJson: '["Smith, John", "Ann Lee"]', year: '2021-05' })).toBe(
      'Smith & Lee 2021'
    )
    expect(buildAuthorYearKey({ id: '1', authorsJson: '["A Smith","B Lee","C Wu"]', year: '' })).toBe(
      'Smith et al. n.d.'
    )
    expect(buildAuthorYearKey({ id: '1', authorsJson: '["张三","李四","王五"]', year: '2020' })).toBe('张三等 2020')
    expect(buildAuthorYearKey({ id: '1', title: 'Deep sonar learning methods', year: '2019' })).toBe(
      'Deep sonar learning 2019'
    )
  })

  it('disambiguates same author and year with a/b', () => {
    const keys = assignAuthorYearKeys([
      { id: 'x', authorsJson: '["John Smith"]', year: '2021' },
      { id: 'y', authorsJson: '["Jane Smith"]', year: '2021' },
      { id: 'z', authorsJson: '["Ann Lee"]', year: '2021' }
    ])
    expect(keys.get('x')).toBe('Smith 2021a')
    expect(keys.get('y')).toBe('Smith 2021b')
    expect(keys.get('z')).toBe('Lee 2021')
  })
})

describe('splitAnswerSentences', () => {
  it('keeps trailing markers with the previous sentence and does not split decimals or et al.', () => {
    expect(
      splitAnswerSentences(
        'Accuracy reached 0.983 in Smith et al. tests [P1]. It was robust. [P2]\n## 结论\n效果更好 [P3]。'
      )
    ).toEqual([
      'Accuracy reached 0.983 in Smith et al. tests [P1].',
      'It was robust. [P2]',
      '## 结论',
      '效果更好 [P3]。'
    ])
  })
})

describe('mapGroundedAnswer', () => {
  const passages = buildPassages(
    [
      {
        chunk: { chunkId: 'r1:a', referenceId: 'r1', pageNumber: 3, blockIds: ['a', 'a2'], text: 'Accuracy was 0.98.' },
        score: 2
      },
      {
        chunk: { chunkId: 'r2:c', referenceId: 'r2', pageNumber: 7, blockIds: ['c'], text: 'Noise hurts recall.' },
        score: 1
      }
    ],
    [
      { id: 'r1', projectId: 'p1', title: 'Paper One', authorsJson: '["John Smith"]', year: '2021' },
      { id: 'r2', projectId: 'p1', title: 'Paper Two', authorsJson: '["Ann Lee","Bo Wu"]', year: '2022' }
    ]
  )

  it('maps passage markers to author-year-page citations that point at the source block', () => {
    expect(passages.map((passage) => passage.citeLabel)).toEqual(['[Smith 2021, p.3]', '[Lee & Wu 2022, p.7]'])
    const result = mapGroundedAnswer(
      '模型准确率达到 0.98 [P1]。噪声会降低召回率 [P2, P1]。文献库中未找到关于训练时长的数据。',
      passages,
      [{ passageId: 'p1', summary: '报告了准确率', relevance: 9 }]
    )
    expect(result.citations).toEqual([
      expect.objectContaining({
        citationId: 'C1',
        label: '[Smith 2021, p.3]',
        referenceId: 'r1',
        projectId: 'p1',
        blockId: 'a',
        pageNumber: 3,
        summary: '报告了准确率'
      }),
      expect.objectContaining({ citationId: 'C2', label: '[Lee & Wu 2022, p.7]', blockId: 'c' })
    ])
    expect(result.sentences.map((sentence) => [sentence.support, sentence.citationIds])).toEqual([
      ['cited', ['C1']],
      ['cited', ['C2', 'C1']],
      ['not_found', []]
    ])
    expect(result.answerMarkdown).toBe(
      '模型准确率达到 0.98 [Smith 2021, p.3]。\n噪声会降低召回率 [Lee & Wu 2022, p.7] [Smith 2021, p.3]。\n文献库中未找到关于训练时长的数据。'
    )
    expect(result.needsRevision).toBe(false)
  })

  it('flags unknown passage ids and sentences without sources', () => {
    const result = mapGroundedAnswer('# Answer\nIt works well [P9]. Another claim.', passages)
    expect(result.invalidPassageIds).toEqual(['P9'])
    expect(result.uncitedSentences).toEqual(['It works well.', 'Another claim.'])
    expect(result.sentences[0]).toEqual({ text: '# Answer', citationIds: [], support: 'cited' })
    expect(result.needsRevision).toBe(true)
  })
})
