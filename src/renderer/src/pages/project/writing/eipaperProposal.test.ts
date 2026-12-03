import { describe, expect, it } from 'vitest'

import {
  clearAnnotationProposal,
  parseEIPaperDocument,
  projectMarkdownToPlainText,
  updateDocumentMarkdown
} from './eipaper'

describe('EIPaper proposal actions', () => {
  function createPolishProposalDocument() {
    const markdown = ['# 第3章BSCQT-DCAM轻量级水声目标识别方法', '', '3.1 引言'].join('\n')
    const projection = projectMarkdownToPlainText(markdown)
    const start = projection.text.indexOf('第3章')
    const end = projection.text.indexOf('\n')
    const document = parseEIPaperDocument(
      JSON.stringify({
        kind: 'easyidea.paper',
        version: 3,
        meta: { title: 'demo' },
        markdown,
        annotations: [
          {
            id: 'polish-proposal',
            kind: 'polish',
            origin: 'user',
            riskLevel: 'low',
            score: null,
            sourceExcerpt: projection.text.slice(start, end),
            start,
            end,
            status: 'proposal',
            proposalText: '第3章 BSCQT-DCAM轻量级水声目标识别方法'
          }
        ],
        uiState: {}
      })
    )

    return { document, markdown }
  }

  it('marks dismissed proposal annotations as reverted instead of pending', () => {
    const { document } = createPolishProposalDocument()

    const dismissed = clearAnnotationProposal(document, 'polish-proposal')

    expect(dismissed.annotations[0]).toMatchObject({
      proposalText: undefined,
      status: 'reverted'
    })
  })

  it('preserves reverted proposal annotations through markdown updates', () => {
    const { document, markdown } = createPolishProposalDocument()
    const dismissed = clearAnnotationProposal(document, 'polish-proposal')

    const updated = updateDocumentMarkdown(dismissed, `${markdown}\n\n新增段落。`)

    expect(updated.annotations[0]).toMatchObject({
      proposalText: undefined,
      status: 'reverted'
    })
  })
})
