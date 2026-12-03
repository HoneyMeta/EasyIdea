import { describe, expect, it } from 'vitest'

import { stripEchoedToolTranscript } from './utils'

describe('stripEchoedToolTranscript', () => {
  it('removes echoed tool transcript paragraphs while keeping the real answer', () => {
    const input = [
      '[idea_add_node] ???:\n{"success":true,"newNodeId":"node_1"}',
      '[idea_add_node] ???:\n{"success":true,"newNodeId":"node_2"}',
      '请根据结果继续回答用户。如果所有操作已完成，直接输出总结即可，不需要再调用工具。',
      '已为当前节点补充了 2 个子节点，接下来建议继续细化验证方案。'
    ].join('\n\n')

    expect(stripEchoedToolTranscript(input)).toBe('已为当前节点补充了 2 个子节点，接下来建议继续细化验证方案。')
  })
})
