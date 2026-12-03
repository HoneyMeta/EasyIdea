import { describe, expect, it } from 'vitest'

import { OpenCodeEventTransformer } from '../transform'

describe('OpenCodeEventTransformer', () => {
  it('converts text delta events into text chunks', () => {
    const transformer = new OpenCodeEventTransformer('session-1')

    const result = transformer.transform({
      payload: {
        type: 'message.part.delta',
        properties: {
          sessionID: 'session-1',
          messageID: 'message-1',
          partID: 'part-1',
          field: 'text',
          delta: 'hello'
        }
      }
    })

    expect(result.error).toBeUndefined()
    expect(result.done).toBeUndefined()
    expect(result.chunks.map((item) => item.type)).toEqual(['text-start', 'text-delta'])
    expect(result.chunks[1]).toMatchObject({ type: 'text-delta', text: 'hello' })
  })

  it('accepts direct event payloads from the root /event stream', () => {
    const transformer = new OpenCodeEventTransformer('session-1')

    const result = transformer.transform({
      type: 'message.part.delta',
      properties: {
        sessionID: 'session-1',
        messageID: 'message-1',
        partID: 'part-1',
        field: 'text',
        delta: 'hello'
      }
    })

    expect(result.error).toBeUndefined()
    expect(result.done).toBeUndefined()
    expect(result.chunks.map((item) => item.type)).toEqual(['text-start', 'text-delta'])
    expect(result.chunks[1]).toMatchObject({ type: 'text-delta', text: 'hello' })
  })

  it('keeps user message text parts out of the assistant stream', () => {
    const transformer = new OpenCodeEventTransformer('session-1')

    transformer.transform({
      type: 'message.updated',
      properties: {
        sessionID: 'session-1',
        info: {
          id: 'message-user-1',
          role: 'user',
          sessionID: 'session-1'
        }
      }
    })

    const result = transformer.transform({
      type: 'message.part.updated',
      properties: {
        sessionID: 'session-1',
        part: {
          id: 'part-user-1',
          messageID: 'message-user-1',
          sessionID: 'session-1',
          text: 'selected context payload',
          type: 'text'
        }
      }
    })

    expect(result.error).toBeUndefined()
    expect(result.done).toBeUndefined()
    expect(result.chunks).toEqual([])
  })

  it('requires an assistant message role when strict streaming is enabled', () => {
    const transformer = new OpenCodeEventTransformer('session-1', { requireAssistantMessageRole: true })

    expect(
      transformer.transform({
        type: 'message.part.delta',
        properties: {
          sessionID: 'session-1',
          messageID: 'message-unknown',
          partID: 'part-unknown',
          field: 'text',
          delta: 'hidden'
        }
      }).chunks
    ).toEqual([])

    transformer.transform({
      type: 'message.updated',
      properties: {
        sessionID: 'session-1',
        info: {
          id: 'message-user-1',
          role: 'user',
          sessionID: 'session-1'
        }
      }
    })

    expect(
      transformer.transform({
        type: 'message.part.delta',
        properties: {
          sessionID: 'session-1',
          messageID: 'message-user-1',
          partID: 'part-user-1',
          field: 'text',
          delta: 'also hidden'
        }
      }).chunks
    ).toEqual([])

    transformer.transform({
      type: 'message.updated',
      properties: {
        sessionID: 'session-1',
        info: {
          id: 'message-assistant-1',
          role: 'assistant',
          sessionID: 'session-1'
        }
      }
    })

    const result = transformer.transform({
      type: 'message.part.delta',
      properties: {
        sessionID: 'session-1',
        messageID: 'message-assistant-1',
        partID: 'part-assistant-1',
        field: 'text',
        delta: 'visible'
      }
    })

    expect(result.chunks.map((item) => item.type)).toEqual(['text-start', 'text-delta'])
    expect(result.chunks[1]).toMatchObject({ type: 'text-delta', text: 'visible' })
  })

  it('emits a closing text-end when the text part completes', () => {
    const transformer = new OpenCodeEventTransformer('session-1')

    transformer.transform({
      payload: {
        type: 'message.part.delta',
        properties: {
          sessionID: 'session-1',
          partID: 'part-1',
          field: 'text',
          delta: 'hello'
        }
      }
    })

    const result = transformer.transform({
      payload: {
        type: 'message.part.updated',
        properties: {
          part: {
            id: 'part-1',
            sessionID: 'session-1',
            type: 'text',
            text: 'hello world',
            time: { start: 1, end: 2 }
          }
        }
      }
    })

    expect(result.chunks).toHaveLength(1)
    expect(result.chunks[0]).toMatchObject({
      type: 'text-end',
      providerMetadata: { text: { value: 'hello world' } }
    })
  })

  it('backfills text chunks when only the final part update arrives', () => {
    const transformer = new OpenCodeEventTransformer('session-1')

    const result = transformer.transform({
      payload: {
        type: 'message.part.updated',
        properties: {
          part: {
            id: 'part-1',
            sessionID: 'session-1',
            type: 'text',
            text: 'done',
            time: { start: 1, end: 2 }
          }
        }
      }
    })

    expect(result.chunks.map((item) => item.type)).toEqual(['text-start', 'text-delta', 'text-end'])
  })

  it('emits tool-call and tool-result for a completed tool part', () => {
    const transformer = new OpenCodeEventTransformer('session-1')

    const result = transformer.transform({
      payload: {
        type: 'message.part.updated',
        properties: {
          part: {
            id: 'part-tool-1',
            sessionID: 'session-1',
            type: 'tool',
            callID: 'call-1',
            tool: 'bash',
            state: {
              status: 'completed',
              input: { command: 'pwd' },
              output: '/repo',
              title: 'bash',
              metadata: {},
              time: { start: 1, end: 2 }
            }
          }
        }
      }
    })

    expect(result.chunks.map((item) => item.type)).toEqual(['tool-call', 'tool-result'])
    expect(result.chunks[0]).toMatchObject({
      type: 'tool-call',
      toolCallId: 'session-1:call-1',
      toolName: 'Bash',
      input: { command: 'pwd' },
      providerExecuted: true
    })
    expect(result.chunks[1]).toMatchObject({
      type: 'tool-result',
      toolCallId: 'session-1:call-1',
      toolName: 'Bash',
      input: { command: 'pwd' },
      output: '/repo',
      providerExecuted: true
    })
  })

  it('does not duplicate tool-call when a tool progresses from pending to completed', () => {
    const transformer = new OpenCodeEventTransformer('session-1')

    const pending = transformer.transform({
      payload: {
        type: 'message.part.updated',
        properties: {
          part: {
            id: 'part-tool-1',
            sessionID: 'session-1',
            type: 'tool',
            callID: 'call-1',
            tool: 'read',
            state: {
              status: 'pending',
              input: { filePath: 'README.md' },
              raw: '{}'
            }
          }
        }
      }
    })

    const completed = transformer.transform({
      payload: {
        type: 'message.part.updated',
        properties: {
          part: {
            id: 'part-tool-1',
            sessionID: 'session-1',
            type: 'tool',
            callID: 'call-1',
            tool: 'read',
            state: {
              status: 'completed',
              input: { filePath: 'README.md' },
              output: 'content',
              title: 'read',
              metadata: {},
              time: { start: 1, end: 2 }
            }
          }
        }
      }
    })

    expect(pending.chunks.map((item) => item.type)).toEqual(['tool-call'])
    expect(completed.chunks.map((item) => item.type)).toEqual(['tool-result'])
    expect(completed.chunks[0]).toMatchObject({
      type: 'tool-result',
      toolCallId: 'session-1:call-1',
      toolName: 'Read',
      output: 'content'
    })
  })

  it('converts tool failures into tool-error chunks', () => {
    const transformer = new OpenCodeEventTransformer('session-1')

    const result = transformer.transform({
      payload: {
        type: 'message.part.updated',
        properties: {
          part: {
            id: 'part-tool-1',
            sessionID: 'session-1',
            type: 'tool',
            callID: 'call-1',
            tool: 'write',
            state: {
              status: 'error',
              input: { filePath: 'README.md' },
              error: 'permission denied',
              metadata: {},
              time: { start: 1, end: 2 }
            }
          }
        }
      }
    })

    expect(result.chunks.map((item) => item.type)).toEqual(['tool-call', 'tool-error'])
    expect(result.chunks[1]).toMatchObject({
      type: 'tool-error',
      toolCallId: 'session-1:call-1',
      toolName: 'Write',
      error: 'permission denied',
      providerExecuted: true
    })
  })

  it('turns idle status into a finish chunk', () => {
    const transformer = new OpenCodeEventTransformer('session-1')

    transformer.transform({
      payload: {
        type: 'session.status',
        properties: {
          sessionID: 'session-1',
          status: { type: 'busy' }
        }
      }
    })

    const result = transformer.transform({
      payload: {
        type: 'session.status',
        properties: {
          sessionID: 'session-1',
          status: { type: 'idle' }
        }
      }
    })

    expect(result.done).toBe(true)
    expect(result.chunks[0]).toMatchObject({ type: 'finish', finishReason: 'stop' })
  })

  it('ignores an idle status that arrives before the session starts streaming', () => {
    const transformer = new OpenCodeEventTransformer('session-1')

    const result = transformer.transform({
      payload: {
        type: 'session.status',
        properties: {
          sessionID: 'session-1',
          status: { type: 'idle' }
        }
      }
    })

    expect(result.done).toBeUndefined()
    expect(result.chunks).toEqual([])
  })

  it('turns legacy session.idle events into a finish chunk', () => {
    const transformer = new OpenCodeEventTransformer('session-1')

    transformer.transform({
      payload: {
        type: 'session.status',
        properties: {
          sessionID: 'session-1',
          status: { type: 'busy' }
        }
      }
    })

    const result = transformer.transform({
      payload: {
        type: 'session.idle',
        properties: {
          sessionID: 'session-1'
        }
      }
    })

    expect(result.done).toBe(true)
    expect(result.chunks[0]).toMatchObject({ type: 'finish', finishReason: 'stop' })
  })

  it('keeps auto compaction internals out of the visible stream while showing a status row', () => {
    const transformer = new OpenCodeEventTransformer('session-1')

    transformer.transform({
      payload: {
        type: 'session.status',
        properties: {
          sessionID: 'session-1',
          status: { type: 'busy' }
        }
      }
    })

    expect(
      transformer.transform({
        payload: {
          type: 'message.part.updated',
          properties: {
            part: {
              auto: true,
              id: 'part-compact',
              messageID: 'message-compact',
              overflow: true,
              sessionID: 'session-1',
              type: 'compaction'
            }
          }
        }
      }).chunks
    ).toEqual([])

    const compacted = transformer.transform({
      payload: {
        type: 'session.compacted',
        properties: {
          sessionID: 'session-1'
        }
      }
    })
    expect(compacted.chunks).toEqual([
      expect.objectContaining({
        body: [
          '较早的对话内容已自动压缩为摘要。',
          '本次压缩由上下文长度接近或达到模型上限触发。',
          '后续回答会继续基于压缩后的上下文。'
        ].join('\n'),
        providerMetadata: {
          easyidea: {
            auto: true,
            compaction: true,
            overflow: true
          },
          opencode: {
            event: 'session.compacted',
            session_id: 'session-1'
          }
        },
        status: 'info',
        title: '已自动压缩上下文',
        type: 'status'
      })
    ])

    const idleAfterCompact = transformer.transform({
      payload: {
        type: 'session.idle',
        properties: {
          sessionID: 'session-1'
        }
      }
    })
    expect(idleAfterCompact.done).toBeUndefined()
    expect(idleAfterCompact.chunks).toEqual([])

    const syntheticContinue = transformer.transform({
      payload: {
        type: 'message.part.updated',
        properties: {
          part: {
            id: 'part-continue',
            messageID: 'message-continue',
            metadata: { compaction_continue: true },
            sessionID: 'session-1',
            synthetic: true,
            text: 'Continue if you have next steps.',
            time: { start: 1, end: 1 },
            type: 'text'
          }
        }
      }
    })
    expect(syntheticContinue.chunks).toEqual([])

    const continuationDelta = transformer.transform({
      payload: {
        type: 'message.part.delta',
        properties: {
          delta: 'resumed',
          field: 'text',
          partID: 'part-final',
          sessionID: 'session-1'
        }
      }
    })
    expect(continuationDelta.chunks.map((item) => item.type)).toEqual(['text-start', 'text-delta'])
    expect(continuationDelta.chunks[1]).toMatchObject({ text: 'resumed' })
    expect(continuationDelta.chunks[0]).toMatchObject({
      providerMetadata: { easyidea: { postCompactionContinuation: true } }
    })
    expect(continuationDelta.chunks[1]).toMatchObject({
      providerMetadata: { easyidea: { postCompactionContinuation: true } }
    })

    const done = transformer.transform({
      payload: {
        type: 'session.idle',
        properties: {
          sessionID: 'session-1'
        }
      }
    })
    expect(done.done).toBe(true)
  })

  describe('context overflow (e.g. EasyIdea proxy 413 PAYLOAD_TOO_LARGE)', () => {
    const overflowErrorEvent = {
      payload: {
        type: 'session.error',
        properties: {
          sessionID: 'session-1',
          error: {
            name: 'ContextOverflowError',
            data: {
              message:
                'Payload Too Large: EasyIdea request body is too large before proxying. Please compact or clear older tool history.',
              responseBody:
                '{"error":"PAYLOAD_TOO_LARGE","message":"EasyIdea request body is too large before proxying.","bytes":9606392,"limitBytes":8388608}'
            }
          }
        }
      }
    }

    it('keeps following the stream while OpenCode auto-compacts and replays the turn', () => {
      const transformer = new OpenCodeEventTransformer('session-1', { requireAssistantMessageRole: true })

      const overflow = transformer.transform(overflowErrorEvent)
      expect(overflow.error).toBeUndefined()
      expect(overflow.done).toBeUndefined()
      expect(overflow.chunks).toEqual([
        expect.objectContaining({
          type: 'status',
          status: 'info',
          title: '对话里累积的图片太多，请求超过上限，正在自动压缩后继续',
          providerMetadata: expect.objectContaining({
            easyidea: { contextOverflow: true, payloadTooLarge: true }
          })
        })
      ])
      expect((overflow.chunks[0] as { body?: string }).body).toContain('9.2 MB')

      transformer.transform({
        payload: {
          type: 'message.part.updated',
          properties: {
            part: {
              auto: true,
              id: 'part-compact',
              messageID: 'message-compact',
              overflow: true,
              sessionID: 'session-1',
              type: 'compaction'
            }
          }
        }
      })
      expect(
        transformer.transform({ payload: { type: 'session.compacted', properties: { sessionID: 'session-1' } } })
          .chunks[0]
      ).toMatchObject({ type: 'status', title: '已自动压缩上下文' })

      // OpenCode 重放的用户消息不能当作助手输出流出
      transformer.transform({
        payload: {
          type: 'message.updated',
          properties: { info: { id: 'message-replay', role: 'user', sessionID: 'session-1' } }
        }
      })
      expect(
        transformer.transform({
          payload: {
            type: 'message.part.updated',
            properties: {
              part: {
                id: 'part-replay',
                messageID: 'message-replay',
                sessionID: 'session-1',
                text: '请把当前 DataHub 条目转换为可编辑的 draw.io 图形。',
                type: 'text'
              }
            }
          }
        }).chunks
      ).toEqual([])

      transformer.transform({
        payload: {
          type: 'message.updated',
          properties: { info: { id: 'message-assistant', role: 'assistant', sessionID: 'session-1' } }
        }
      })
      const toolCall = transformer.transform({
        payload: {
          type: 'message.part.updated',
          properties: {
            part: {
              callID: 'call-1',
              id: 'part-tool',
              messageID: 'message-assistant',
              sessionID: 'session-1',
              state: { input: { itemId: 'item-1' }, status: 'running' },
              tool: 'easyidea-domain_datahub_canvas_status',
              type: 'tool'
            }
          }
        }
      })
      expect(toolCall.chunks.map((chunk) => chunk.type)).toEqual(['tool-call'])

      const done = transformer.transform({
        payload: { type: 'session.status', properties: { sessionID: 'session-1', status: { type: 'idle' } } }
      })
      expect(done.error).toBeUndefined()
      expect(done.done).toBe(true)
    })

    it('fails the turn when the session goes idle without OpenCode starting a compaction', () => {
      const transformer = new OpenCodeEventTransformer('session-1')

      expect(transformer.transform(overflowErrorEvent).error).toBeUndefined()

      const idle = transformer.transform({
        payload: { type: 'session.status', properties: { sessionID: 'session-1', status: { type: 'idle' } } }
      })
      expect(idle.done).toBeUndefined()
      expect(idle.error?.message).toContain('Payload Too Large')
    })

    it('fails the turn when the context still overflows during or after the recovery compaction', () => {
      const transformer = new OpenCodeEventTransformer('session-1')

      expect(transformer.transform(overflowErrorEvent).error).toBeUndefined()
      transformer.transform({
        payload: {
          type: 'message.part.updated',
          properties: {
            part: {
              auto: true,
              id: 'part-compact',
              messageID: 'message-compact',
              sessionID: 'session-1',
              type: 'compaction'
            }
          }
        }
      })

      const secondOverflow = transformer.transform({
        payload: {
          type: 'session.error',
          properties: {
            sessionID: 'session-1',
            error: {
              name: 'ContextOverflowError',
              data: { message: 'Session too large to compact - context exceeds model limit even after stripping media' }
            }
          }
        }
      })
      expect(secondOverflow.chunks).toEqual([])
      expect(secondOverflow.error?.message).toBe(
        'Session too large to compact - context exceeds model limit even after stripping media'
      )
    })
  })

  it('converts session errors into readable Error objects', () => {
    const transformer = new OpenCodeEventTransformer('session-1')

    const result = transformer.transform({
      payload: {
        type: 'session.error',
        properties: {
          sessionID: 'session-1',
          error: {
            name: 'APIError',
            data: {
              message: 'quota exceeded',
              statusCode: 429,
              isRetryable: false,
              responseBody: '{"error":"quota"}',
              metadata: {
                url: 'https://api.example.com/v1/chat'
              }
            }
          }
        }
      }
    })

    expect(result.chunks).toEqual([])
    expect(result.error).toBeInstanceOf(Error)
    expect(result.error?.message).toBe(
      [
        'quota exceeded',
        'status: 429',
        'retryable: false',
        'response: {"error":"quota"}',
        'metadata: {"url":"https://api.example.com/v1/chat"}'
      ].join('\n')
    )
  })
})
