import { describe, expect, it } from 'vitest'

import { type CapabilityModel, isEmbeddingModel, isVisionModel, lowerBaseModelName } from '../modelCapabilities'

const model = (id: string, extra: Partial<CapabilityModel> = {}): CapabilityModel => ({
  id,
  name: id,
  provider: 'my-gateway',
  ...extra
})
const marked = (id: string, isUserSelected: boolean) =>
  model(id, { capabilities: [{ type: 'vision', isUserSelected }] })

describe('isVisionModel (shared by the chat inputs and the engine)', () => {
  it('recognises a user-added model by its name when the user set nothing', () => {
    expect(isVisionModel(model('gpt-4o'))).toBe(true)
    expect(isVisionModel(model('openai/gpt-4o:free'))).toBe(true)
    expect(isVisionModel(model('claude-sonnet-4-5'))).toBe(true)
    expect(isVisionModel(model('qwen3-vl-plus'))).toBe(true)
    expect(isVisionModel(model('deepseek-chat'))).toBe(false)
    expect(isVisionModel(model('o3-mini'))).toBe(false)
  })

  it("lets the user's own setting win over the name", () => {
    expect(isVisionModel(marked('gpt-4o', false))).toBe(false)
    expect(isVisionModel(marked('deepseek-chat', true))).toBe(true)
    // a capability without the user's setting is not one
    expect(isVisionModel(model('deepseek-chat', { capabilities: [{ type: 'vision' }] }))).toBe(false)
  })

  it('keeps the EasyIdea models as they are', () => {
    const capabilities = [{ type: 'vision', isUserSelected: true }]
    const agent = model('easyidea-expert-agent', { provider: 'easyidea', capabilities })
    const enterprise = model('easyidea-enterprise-expert-agent', { provider: 'easyidea-enterprise', capabilities })
    expect(isVisionModel(agent)).toBe(true)
    expect(isVisionModel(enterprise)).toBe(true)
    expect(isVisionModel(model('easyidea-top-image-model', { provider: 'easyidea' }))).toBe(false)
  })

  it('reads Doubao endpoints by their display name, and never counts embedding models or no model', () => {
    expect(isVisionModel(model('ep-2025', { provider: 'doubao', name: 'doubao-seed-1.6' }))).toBe(true)
    expect(isVisionModel(model('ep-2025', { provider: 'doubao', name: 'doubao-pro-32k' }))).toBe(false)
    const embedding = model('gpt-4o', { capabilities: [{ type: 'embedding', isUserSelected: true }] })
    expect(isEmbeddingModel(embedding)).toBe(true)
    expect(isVisionModel(embedding)).toBe(false)
    expect(isVisionModel(undefined)).toBe(false)
    expect(isVisionModel(null)).toBe(false)
  })
})

describe('lowerBaseModelName', () => {
  it('keeps the part after the last separator, lower-cased, without a free or cloud suffix', () => {
    expect(lowerBaseModelName('Qwen/Qwen3-VL-Plus:free')).toBe('qwen3-vl-plus')
    expect(lowerBaseModelName('gpt-oss:120b:cloud')).toBe('gpt-oss:120b')
    expect(lowerBaseModelName('deepseek-r1(free)')).toBe('deepseek-r1')
    expect(lowerBaseModelName('a|b|C', '|')).toBe('c')
  })
})
