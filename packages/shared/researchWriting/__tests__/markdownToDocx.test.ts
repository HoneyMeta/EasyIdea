import { describe, expect, it } from 'vitest'

import { markdownToDocxBlocks } from '../markdownToDocx'

describe('markdownToDocxBlocks', () => {
  it('keeps quotes separate from responses and strips inline markers', () => {
    const blocks = markdownToDocxBlocks(
      [
        '## Reviewer 1',
        '> **Comment 1.1**: The baseline',
        '> is weak.',
        'Response: We added `ResNet` [here](https://x.org).',
        '- item',
        '2. second',
        '| a | b |',
        '|---|---|',
        '| 1 | 2 |'
      ].join('\n')
    )
    expect(blocks).toEqual([
      { type: 'heading', level: 2, text: 'Reviewer 1' },
      { type: 'paragraph', quote: true, text: 'Comment 1.1: The baseline is weak.' },
      { type: 'paragraph', text: 'Response: We added ResNet here (https://x.org).' },
      { type: 'paragraph', text: '• item' },
      { type: 'paragraph', text: '2. second' },
      {
        type: 'table',
        rows: [
          ['a', 'b'],
          ['1', '2']
        ]
      }
    ])
  })
})
