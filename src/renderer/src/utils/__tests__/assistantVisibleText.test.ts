import { MessageBlockType } from '@renderer/types/newMessage'
import { describe, expect, it } from 'vitest'

import { joinUserVisibleTextBlocks, sanitizeAssistantVisibleText } from '../assistantVisibleText'

describe('assistantVisibleText', () => {
  describe('sanitizeAssistantVisibleText', () => {
    it('removes routed codex protocol lines', () => {
      const input = '正常正文\n\nto=all:final code\n\nanalysis to=worker:step\n\n保留内容'

      expect(sanitizeAssistantVisibleText(input)).toBe('正常正文\n\n保留内容')
    })

    it('removes tagged tool protocol sections including truncated tails', () => {
      const input = `先读取文件

<|tool_calls_section_begin|>
<|tool_call_begin|> functions.file_read:1 <|tool_call_argument_begin|> {"filePath":"a.txt"} <|tool_call_end|>
<|tool_calls_section_end|>

然后继续

<|tool_call_begin|> functions.file_write:2 <|tool_call_argument_begin|> {"filePath":"b.txt"}`

      expect(sanitizeAssistantVisibleText(input)).toBe('先读取文件\n\n然后继续')
    })

    it('removes legacy tool markup and keeps ordinary markdown intact', () => {
      const input = '普通中文 **Markdown**\n\n<tool_use>{"name":"search"}</tool_use>\n\n尾部内容'

      expect(sanitizeAssistantVisibleText(input)).toBe('普通中文 **Markdown**\n\n尾部内容')
    })

    it('removes only protocol lines from mixed content', () => {
      const input = '第一段\n\nto=all:final code\n\n第二段\n\ncommentary channel'

      expect(sanitizeAssistantVisibleText(input)).toBe('第一段\n\n第二段')
    })

    it('unwraps local command tags and drops command wrappers', () => {
      const input =
        '<local-command-stdout>保留输出</local-command-stdout>\n<command-message>删除的内部命令</command-message>'

      expect(sanitizeAssistantVisibleText(input)).toBe('保留输出')
    })

    it('removes leaked hidden task context while preserving natural reply text', () => {
      const input = `我先确认一下方向偏好。

入口来源：主页“全流程”。以下内容是内部执行上下文，不要原样展示给用户。
全流程阶段：
阶段 1：和用户多互动来确定方向。

你更偏理论方法、工程落地，还是数据实验？`

      expect(sanitizeAssistantVisibleText(input)).toBe(
        '我先确认一下方向偏好。\n\n你更偏理论方法、工程落地，还是数据实验？'
      )
    })
  })

  describe('joinUserVisibleTextBlocks', () => {
    it('joins assistant-visible blocks for remote replies and sanitizes each block', () => {
      const text = joinUserVisibleTextBlocks(
        [
          { type: MessageBlockType.MAIN_TEXT, content: '主回复\nto=all:final code' },
          { type: MessageBlockType.TRANSLATION, content: '翻译块' },
          { type: MessageBlockType.ERROR, error: { message: 'remote failed' } },
          { type: MessageBlockType.TOOL, content: 'tool payload should be ignored' }
        ],
        {
          includeBlockTypes: [MessageBlockType.MAIN_TEXT, MessageBlockType.TRANSLATION, MessageBlockType.ERROR],
          sanitizeProtocolText: true
        }
      )

      expect(text).toBe('主回复\n\n翻译块\n\nremote failed')
    })

    it('leaves user text unchanged when sanitization is disabled', () => {
      const text = joinUserVisibleTextBlocks(
        [{ type: MessageBlockType.MAIN_TEXT, content: '用户输入\nto=all:should stay' }],
        { includeBlockTypes: [MessageBlockType.MAIN_TEXT], sanitizeProtocolText: false }
      )

      expect(text).toBe('用户输入\nto=all:should stay')
    })
  })
})
