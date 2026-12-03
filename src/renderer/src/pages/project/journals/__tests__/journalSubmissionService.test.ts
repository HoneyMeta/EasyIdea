import { describe, expect, it } from 'vitest'

import {
  buildSubmissionBingQuery,
  buildSubmissionErrorDetail,
  flattenNotesTree,
  pickCorrespondingAuthor,
  pickLatestArtifact
} from '../journalSubmissionUtils'

describe('journalSubmissionService helpers', () => {
  it('builds the fixed Bing query', () => {
    expect(buildSubmissionBingQuery('Nature')).toBe('Nature official site submission')
  })

  it('flattens nested notes trees in traversal order', () => {
    const nodes = [
      {
        id: 'root',
        type: 'directory',
        externalPath: '/root',
        children: [
          { id: 'file-a', type: 'file', externalPath: '/root/a.pdf', children: [] },
          {
            id: 'dir-b',
            type: 'directory',
            externalPath: '/root/b',
            children: [{ id: 'file-b', type: 'file', externalPath: '/root/b/main.tex', children: [] }]
          }
        ]
      }
    ] as any

    expect(flattenNotesTree(nodes).map((item) => item.id)).toEqual(['root', 'file-a', 'dir-b', 'file-b'])
  })

  it('prefers corresponding author, then self, then first author', () => {
    const authors = [
      { id: 'a1', name: 'First', orderIndex: 0, isCorresponding: false, isSelf: false },
      { id: 'a2', name: 'Self', orderIndex: 1, isCorresponding: false, isSelf: true },
      { id: 'a3', name: 'Corr', orderIndex: 2, isCorresponding: true, isSelf: false }
    ] as any

    expect(pickCorrespondingAuthor(authors)?.id).toBe('a3')
    expect(pickCorrespondingAuthor(authors, { name: 'Manual' })?.name).toBe('Manual')
    expect(
      pickCorrespondingAuthor([
        { id: 'b1', name: 'Lead', orderIndex: 0, isCorresponding: false, isSelf: false },
        { id: 'b2', name: 'Self', orderIndex: 1, isCorresponding: false, isSelf: true }
      ] as any)?.id
    ).toBe('b2')
  })
  it('builds an error detail from stack information', () => {
    const error = new Error('\u6295\u7a3f\u5f15\u64ce\u542f\u52a8\u5931\u8d25')
    error.stack =
      'Error: \u6295\u7a3f\u5f15\u64ce\u542f\u52a8\u5931\u8d25\n    at startSubmissionAutomation (journalSubmissionRuntime.ts:619:3)'

    expect(buildSubmissionErrorDetail(error)).toContain('startSubmissionAutomation')
    expect(buildSubmissionErrorDetail('plain-text-only')).toBeUndefined()
  })

  it('picks the latest matching artifact by updated time', () => {
    const nodes = [
      { id: 'old', type: 'file', externalPath: '/paper/old.pdf', updatedAt: '2025-01-01T00:00:00.000Z', children: [] },
      { id: 'new', type: 'file', externalPath: '/paper/new.pdf', updatedAt: '2025-02-01T00:00:00.000Z', children: [] },
      { id: 'tex', type: 'file', externalPath: '/paper/main.tex', updatedAt: '2025-03-01T00:00:00.000Z', children: [] }
    ] as any

    expect(pickLatestArtifact(nodes, (node) => node.externalPath.endsWith('.pdf'), '主稿 PDF', 'pdf')?.path).toBe(
      '/paper/new.pdf'
    )
  })
})
