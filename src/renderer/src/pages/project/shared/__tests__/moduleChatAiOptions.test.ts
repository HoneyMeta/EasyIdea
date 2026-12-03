import { afterEach, describe, expect, it } from 'vitest'

import { loadModuleChatAiOptions, saveModuleChatAiOptions } from '../moduleChatAiOptions'

describe('moduleChatAiOptions', () => {
  const projectId = 'project-123'

  afterEach(() => {
    window.localStorage.clear()
  })

  it('returns disabled options by default', () => {
    expect(loadModuleChatAiOptions(projectId)).toEqual({
      enableReasoning: false
    })
  })

  it('persists options by project id', () => {
    saveModuleChatAiOptions(projectId, {
      enableReasoning: true
    })

    expect(loadModuleChatAiOptions(projectId)).toEqual({
      enableReasoning: true
    })
    expect(loadModuleChatAiOptions('another-project')).toEqual({
      enableReasoning: false
    })
  })

  it('ignores legacy web search options because module chat always enables web search', () => {
    window.localStorage.setItem(
      `easyidea:module-chat:ai-options:${projectId}`,
      JSON.stringify({
        enableReasoning: true,
        enableWebSearch: false
      })
    )

    expect(loadModuleChatAiOptions(projectId)).toEqual({
      enableReasoning: true
    })
  })
})
