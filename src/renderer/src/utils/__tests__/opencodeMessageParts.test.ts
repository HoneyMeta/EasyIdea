import { describe, expect, it } from 'vitest'

import {
  getMessageOpenCodeParts,
  getMessageOpenCodeReview,
  getMessageOpenCodeSessionId,
  mergeMessageOpenCodeParts,
  mergeMessageOpenCodeReview,
  mergeMessageOpenCodeSessionId
} from '../opencodeMessageParts'

describe('opencodeMessageParts metadata helpers', () => {
  it('round-trips structured parts through provider metadata', () => {
    const parts = [
      { id: 'text-1', type: 'text' as const, text: '结构化回答' },
      { id: 'tool-1', type: 'tool' as const, toolCallId: 'tool-1', toolName: 'Read', status: 'done' as const }
    ]

    const providerMetadata = mergeMessageOpenCodeParts(undefined, parts)
    const restored = getMessageOpenCodeParts({ providerMetadata } as any)

    expect(restored).toEqual(parts)
    expect(restored).not.toBe(parts)
  })

  it('keeps OpenCode parts and review metadata side by side', () => {
    const parts = [{ id: 'text-1', type: 'text' as const, text: 'done' }]
    const review = {
      diffs: [
        {
          additions: 2,
          deletions: 1,
          file: 'src/example.ts',
          patch: '@@ -1 +1 @@\n-old\n+new',
          status: 'modified' as const
        }
      ],
      sessionId: 'session-1',
      workingDirectory: 'F:/tmp/project'
    }

    const withParts = mergeMessageOpenCodeParts({ easyidea: { existing: true } } as any, parts)
    const providerMetadata = mergeMessageOpenCodeReview(withParts, review)

    expect(getMessageOpenCodeParts({ providerMetadata } as any)).toEqual(parts)
    expect(getMessageOpenCodeReview({ providerMetadata } as any)).toEqual(review)
    expect((providerMetadata as any).easyidea.existing).toBe(true)
  })

  it('round-trips actual OpenCode session id through provider metadata', () => {
    const providerMetadata = mergeMessageOpenCodeSessionId({ easyidea: { existing: true } } as any, ' session-1 ')

    expect(getMessageOpenCodeSessionId({ providerMetadata } as any)).toBe('session-1')
    expect((providerMetadata as any).easyidea.existing).toBe(true)
  })
})
