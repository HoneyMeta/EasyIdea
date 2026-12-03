// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { type OpenCodeMessagePart, settleInterruptedToolParts } from '../openCodeMessageParts'

describe('settleInterruptedToolParts', () => {
  it('turns tool steps left running in a finished message into interrupted errors', () => {
    const parts = [
      { id: 't1', type: 'tool', toolCallId: 'c1', toolName: 'writing_docx_save_revision', status: 'running' },
      { id: 't2', type: 'tool', toolCallId: 'c2', toolName: 'writing_docx_list_targets', status: 'done' }
    ] as OpenCodeMessagePart[]
    const settled = settleInterruptedToolParts(parts, '对话已停止')
    expect(settled?.[0]).toMatchObject({ status: 'error', error: '对话已停止' })
    expect(settled?.[1]).toBe(parts[1])
  })

  it('returns the same array when nothing is running', () => {
    const parts = [{ id: 't', type: 'tool', toolCallId: 'c', toolName: 'x', status: 'done' }] as OpenCodeMessagePart[]
    expect(settleInterruptedToolParts(parts, 'x')).toBe(parts)
    expect(settleInterruptedToolParts(undefined, 'x')).toBeUndefined()
  })
})
