import { describe, expect, it } from 'vitest'

import type { OpenCodeMessagePart } from '../../plan-mode/openCodeMessageParts'
import { extractFinishedBashRuns } from '../experimentRunCapture'

function bashPart(id: string, command: string, extra: Record<string, unknown> = {}): OpenCodeMessagePart {
  return {
    id,
    type: 'tool',
    toolCallId: `sess:${id}`,
    toolName: 'Bash',
    status: 'done',
    input: { command, workdir: 'D:/proj/codes' },
    output: 'acc=0.9',
    providerMetadata: {
      raw: { state: { status: 'completed', metadata: { exit: 0 }, time: { start: 1000, end: 4000 } } }
    },
    ...extra
  } as OpenCodeMessagePart
}

describe('extractFinishedBashRuns', () => {
  it('returns finished Bash parts with timing, exit code and workdir', () => {
    const runs = extractFinishedBashRuns(
      [
        bashPart('a', 'python train.py'),
        { id: 'r', type: 'tool', toolCallId: 'sess:r', toolName: 'Bash', status: 'running', input: { command: 'x' } },
        { id: 't', type: 'text', text: 'hello' } as OpenCodeMessagePart,
        { ...bashPart('w', 'python a.py'), toolName: 'Write' } as OpenCodeMessagePart
      ],
      { nowMs: 5000 }
    )
    expect(runs).toEqual([
      {
        toolCallId: 'sess:a',
        command: 'python train.py',
        workdir: 'D:/proj/codes',
        startedAtMs: 1000,
        endedAtMs: 4000,
        exitCode: 0,
        output: 'acc=0.9'
      }
    ])
  })

  it('skips old parts and marks failed parts without an exit code as exit 1', () => {
    const old = extractFinishedBashRuns([bashPart('a', 'python train.py')], { nowMs: 4000 + 11 * 60 * 1000 })
    expect(old).toEqual([])
    const failed = extractFinishedBashRuns(
      [
        bashPart('b', 'python x.py', { status: 'error', providerMetadata: { raw: { state: { time: { start: 10 } } } } })
      ],
      { nowMs: 20 }
    )
    expect(failed[0]).toMatchObject({ exitCode: 1, startedAtMs: 10, endedAtMs: undefined })
  })
})
