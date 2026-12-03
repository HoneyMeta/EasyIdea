import { describe, expect, it } from 'vitest'

import { buildResponseLetterMarkdown, checkResponseCoverage, splitReviewerComments } from '../reviewerComments'

const ELSEVIER_STYLE = `Dear Dr. Wang,

Your manuscript needs major revision.

Reviewer #1: The paper proposes a detector.

1. The baseline is weak.
Please compare with YOLOv8.

2. Table 3 lacks error bars.

Reviewer #2:
Comment 1: Section 2 is too long.
Comment 2: The ablation in Fig. 5 is unclear;
see line 120.
`

describe('splitReviewerComments', () => {
  it('splits reviewer sections and numbered comments, keeping text verbatim', () => {
    const result = splitReviewerComments(ELSEVIER_STYLE)
    expect(result.preamble).toBe('Dear Dr. Wang,\n\nYour manuscript needs major revision.')
    expect(result.comments.map((c) => c.id)).toEqual(['R1.1', 'R1.2', 'R2.1', 'R2.2'])
    expect(result.comments[0]).toMatchObject({
      reviewer: 'Reviewer #1',
      label: '1.',
      text: 'The baseline is weak.\nPlease compare with YOLOv8.'
    })
    expect(result.comments[3].text).toBe('The ablation in Fig. 5 is unclear;\nsee line 120.')
    expect(result.comments[3].label).toBe('Comment 2:')
    expect(result.sections[0].intro).toBe('The paper proposes a detector.')
    expect(result.warnings).toEqual([])
  })

  it('handles editor sections, major/minor groups with restarting numbers', () => {
    const result = splitReviewerComments(
      [
        "Associate Editor's comments to the author:",
        'Please address all points.',
        '',
        'Referee 1 (Remarks to the Author):',
        'Major comments:',
        '(1) Novelty is limited.',
        '(2) Missing baselines.',
        'Minor comments:',
        '(1) Typo in Eq. 3.',
        '(2) Fig. 2 font is small.'
      ].join('\n')
    )
    expect(result.comments.map((c) => `${c.id}|${c.category ?? ''}|${c.text}`)).toEqual([
      'E.1||Please address all points.',
      'R1.1|Major comments|Novelty is limited.',
      'R1.2|Major comments|Missing baselines.',
      'R1.3|Minor comments|Typo in Eq. 3.',
      'R1.4|Minor comments|Fig. 2 font is small.'
    ])
    expect(result.comments[0].reviewer).toBe("Associate Editor's comments to the author")
    expect(result.warnings[0]).toContain('按段落拆成 1 条')
  })

  it('supports Chinese reviewer headers and numbering', () => {
    const result = splitReviewerComments(
      [
        '审稿人1意见：',
        '1、实验数据不足。',
        '2、参考文献格式不统一。',
        '',
        '审稿专家二：',
        '意见1：摘要过长。',
        '意见2：结论需要精简。'
      ].join('\n')
    )
    expect(result.comments.map((c) => `${c.id}:${c.text}`)).toEqual([
      'R1.1:实验数据不足。',
      'R1.2:参考文献格式不统一。',
      'R2.1:摘要过长。',
      'R2.2:结论需要精简。'
    ])
  })

  it('does not treat sentences mentioning a reviewer as headers, and falls back to paragraphs', () => {
    const result = splitReviewerComments(
      'Reviewer 1 suggested that we add data.\n\nThe second paragraph is a separate concern.'
    )
    expect(result.comments).toHaveLength(2)
    expect(result.comments[0].text).toBe('Reviewer 1 suggested that we add data.')
    expect(result.warnings.length).toBeGreaterThan(0)
  })

  it('does not split on decimals or a single stray number', () => {
    const result = splitReviewerComments('Reviewer 1:\n2.5 mm is too thick.\nAlso 1. the method fails.')
    expect(result.comments).toHaveLength(1)
    expect(result.comments[0].text).toBe('2.5 mm is too thick.\nAlso 1. the method fails.')
  })
})

describe('response letter', () => {
  const split = splitReviewerComments(ELSEVIER_STYLE)

  it('reports missing, unknown and empty responses', () => {
    expect(
      checkResponseCoverage(split.comments, [
        { id: 'R1.1', response: 'Done.' },
        { id: 'R1.2', response: ' ' },
        { id: 'R9.9', response: 'x' }
      ])
    ).toEqual({ missing: ['R2.1', 'R2.2'], unknown: ['R9.9'], empty: ['R1.2'] })
  })

  it('quotes comments verbatim from the split result', () => {
    const markdown = buildResponseLetterMarkdown({
      comments: split.comments,
      sections: split.sections,
      manuscriptTitle: 'A detector',
      responses: [
        {
          id: 'R1.1',
          response: 'We added YOLOv8 as a baseline.',
          changes: [{ location: 'Section 4.2, Table 2', text: 'YOLOv8   reaches 0.85.' }]
        },
        { id: 'R1.2', response: 'We respectfully keep Table 3 because ...' }
      ]
    })
    expect(markdown).toContain('## Reviewer #1')
    expect(markdown).toContain('**General remarks**\n\n> The paper proposes a detector.')
    expect(markdown).toContain('### Comment R1.1\n\n> The baseline is weak.\n> Please compare with YOLOv8.')
    expect(markdown).toContain('- Section 4.2, Table 2\n  "YOLOv8 reaches 0.85."')
    expect(markdown).toContain('*No change to the manuscript.*')
    expect(markdown).toContain(
      '### Comment R2.2\n\n> The ablation in Fig. 5 is unclear;\n> see line 120.\n\n**Response:** [Response pending]'
    )
  })
})
