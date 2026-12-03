import i18n from '@renderer/i18n'
import { beforeAll, describe, expect, it } from 'vitest'

import { projectOpenCodeSessionMessages } from '../OpenCodeMessageProjectionService'

beforeAll(async () => {
  await i18n.changeLanguage('zh-CN')
})

/** An assistant step as the V1-compatible bridge returns it after OpenCode 2 ended the step with finish "error". */
function endedStep(error: Record<string, unknown>) {
  return {
    info: {
      id: 'msg_step',
      role: 'assistant',
      sessionID: 'ses_1',
      time: { created: 1, completed: 2 },
      finish: 'error',
      error
    },
    parts: [
      { id: 'prt_step_0', type: 'text', text: '先读取导图' },
      { id: 'prt_step_finish', type: 'step-finish', reason: 'error', tokens: { total: 120, input: 100, output: 20 } }
    ]
  }
}

function stepStatus(error: Record<string, unknown>) {
  const [message] = projectOpenCodeSessionMessages([endedStep(error)])
  return message.openCodeParts.find((part) => part.type === 'status')
}

describe('the end of an assistant step in the module chat', () => {
  it('shows a step the user stopped as stopped, not as a failure', () => {
    const status = stepStatus({ name: 'MessageAbortedError', data: { message: 'Aborted' } })
    expect(status).toMatchObject({ status: 'info', title: '已停止' })
    expect(JSON.stringify(status)).not.toContain('结束原因')
  })

  it('still shows a step that really failed as failed', () => {
    expect(stepStatus({ name: 'APIError', data: { message: 'upstream 500' } })).toMatchObject({
      status: 'error',
      title: '步骤失败'
    })
  })
})
