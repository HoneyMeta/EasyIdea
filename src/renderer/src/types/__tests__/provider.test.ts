import { describe, expect, it } from 'vitest'

import {
  GroqServiceTiers,
  isSystemProvider,
  isSystemProviderId,
  OpenAIServiceTiers,
  type Provider,
  ProviderTypeSchema,
  SystemProviderIds
} from '../provider'

const BUILTIN = (
  'easyidea easyidea-enterprise silicon aihubmix ocoolai deepseek ppio alayanew qiniu dmxapi burncloud ' +
  'tokenflux 302ai cephalon lanyun ph8 openrouter ollama ovms new-api lmstudio anthropic openai azure-openai ' +
  'gemini vertexai github copilot zhipu yi moonshot baichuan dashscope stepfun doubao infini minimax groq ' +
  'together fireworks nvidia grok hyperbolic mistral jina perplexity modelscope xirang hunyuan tencent-cloud-ti ' +
  'baidu-cloud gpustack voyageai aws-bedrock poe aionly longcat huggingface sophnet gateway cerebras mimo'
).split(' ')

const provider = (over: Partial<Provider>): Provider => ({
  id: 'x',
  type: 'openai',
  name: 'x',
  apiKey: '',
  apiHost: '',
  models: [],
  ...over
})

describe('provider types', () => {
  it('lists every built-in provider id, each mapped to itself', () => {
    expect(Object.keys(SystemProviderIds).sort()).toEqual([...BUILTIN].sort())
    for (const id of BUILTIN) expect(SystemProviderIds[id as keyof typeof SystemProviderIds]).toBe(id)
  })

  it('recognises built-in ids only', () => {
    expect(isSystemProviderId('groq')).toBe(true)
    expect(isSystemProviderId('tencent-cloud-ti')).toBe(true)
    expect(isSystemProviderId('my-provider')).toBe(false)
    expect(isSystemProviderId('toString')).toBe(false)
  })

  it('needs both a built-in id and the isSystem flag for a system provider', () => {
    expect(isSystemProvider(provider({ id: 'openai', isSystem: true }))).toBe(true)
    expect(isSystemProvider(provider({ id: 'openai' }))).toBe(false)
    expect(isSystemProvider(provider({ id: 'gone', isSystem: true }))).toBe(false)
  })

  it('lists the service tiers each vendor offers', () => {
    expect(Object.values(OpenAIServiceTiers).sort()).toEqual(['auto', 'default', 'flex', 'priority'])
    expect(Object.values(GroqServiceTiers).sort()).toEqual(['auto', 'flex', 'on_demand'])
  })

  it('accepts the known provider protocols', () => {
    expect(ProviderTypeSchema.options).toHaveLength(12)
    expect(ProviderTypeSchema.safeParse('vertex-anthropic').success).toBe(true)
    expect(ProviderTypeSchema.safeParse('openai-compatible').success).toBe(false)
  })
})
