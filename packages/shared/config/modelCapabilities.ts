/**
 * Which models take images as input ("vision"), and which are embedding or rerank models (never chat
 * models, so never vision). One rule for the whole app: the renderer's capability checks
 * (config/models: isVisionModel, isEmbeddingModel, isRerankModel) and the engine, which tells OpenCode
 * whether a model accepts images (OpenCodeConversationService), both use these functions. So an image the
 * chat input accepts for a model is also sent to it, and the "this model can't see images" hint matches
 * what is sent.
 *
 * Each check reads the user's own setting for the model first (Settings: model types, stored as a
 * capability with `isUserSelected` true or false), then the model's name. The name is its "base id": the
 * part of its id after the last '/', lower-cased, without a :free / (free) / :cloud suffix.
 */

/** The parts of a model these checks read (the app's Model fits). */
export interface CapabilityModel {
  id: string
  name?: string
  provider?: string
  capabilities?: ReadonlyArray<{ type: string; isUserSelected?: boolean }>
}

/** Suffixes marking free or cloud variants (OpenRouter `:free`, EasyIdea `(free)`, Ollama `:cloud`). */
const VARIANT_SUFFIXES = [':free', '(free)', ':cloud']

/** Lower-cased base name without a variant suffix: "Qwen/Qwen3-VL:free" -> "qwen3-vl". */
export function lowerBaseModelName(modelId: string, separator = '/'): string {
  let name = (modelId.split(separator).pop() as string).toLowerCase()
  for (const suffix of VARIANT_SUFFIXES) {
    if (name.endsWith(suffix)) name = name.replace(suffix, '')
  }
  return name
}

const baseId = (model: CapabilityModel) => lowerBaseModelName(model.id)

/** The user's own setting for a capability of this model, when they made one. */
export function capabilityChoice(model: CapabilityModel, type: string): boolean | undefined {
  return model.capabilities?.find((capability) => capability.type === type)?.isUserSelected
}

/** Doubao models are recognised by provider or id; some of their checks also read the display name. */
export function isDoubaoCapabilityModel(model: CapabilityModel): boolean {
  return model.provider === 'doubao' || baseId(model).includes('doubao')
}

/** One case-insensitive pattern that matches when any of `alternatives` does. */
export function anyPattern(alternatives: readonly string[], flags = 'i'): RegExp {
  return new RegExp(alternatives.map((source) => `(?:${source})`).join('|'), flags)
}

/** A list written as words: one regular expression source per whitespace-separated word. */
const words = (text: string): string[] => text.trim().split(/\s+/)

// ------------------------------------------------------------------ embedding and rerank

/** Name parts of embedding models. */
const EMBEDDING_NAMES = anyPattern([
  '^text-',
  'embed',
  'bge-',
  'e5-',
  'LLM2Vec',
  'retrieval',
  'uae-',
  'gte-',
  'jina-clip',
  'jina-embeddings',
  'voyage-'
])

/** Name parts of rerank models ("re-rank" also covers re-ranker and re-ranking). */
const RERANK_NAMES = anyPattern(['rerank', 're-rank', 'retrieval', 'retriever'])

export const isRerankModel = (m: CapabilityModel): boolean =>
  capabilityChoice(m, 'rerank') ?? RERANK_NAMES.test(baseId(m))

/**
 * Embedding models, by the user's choice or the name. Rerank models and Anthropic's models never
 * are; Doubao names its embedding endpoints only in the display name.
 */
export const isEmbeddingModel = (m: CapabilityModel): boolean => {
  if (!m || isRerankModel(m)) return false
  const chosen = capabilityChoice(m, 'embedding')
  if (chosen !== undefined) return chosen
  if (m.provider === 'anthropic') return false
  return EMBEDDING_NAMES.test(isDoubaoCapabilityModel(m) ? (m.name ?? '') : baseId(m))
}

// ------------------------------------------------------------------ vision

/** Model names that accept images, by vendor; a name counts as a whole word. */
const SEES_IMAGES: string[] = words(`
  llava moondream minicpm internvl2 pixtral deepseek-vl(?:[\\w-]+)? gemma-3(?:-[\\w-]+) gemma3(?:[-:\\w]+)?
  llama-guard-4(?:-[\\w-]+)? llama-4(?:-[\\w-]+)? vision gemini-1\\.5 gemini-2\\.0 gemini-2\\.5
  gemini-3-(?:flash|pro)(?:-preview)? gemini-(flash|pro|flash-lite)-latest gemini-exp claude-3 claude-haiku-4
  claude-sonnet-4 claude-opus-4 glm-4(?:\\.\\d+)?v(?:-[\\w-]+)? qwen-vl qwen2-vl qwen2.5-vl qwen3-vl
  qwen2.5-omni qwen3-omni(?:-[\\w-]+)? qvq qwen-omni(?:-[\\w-]+)? grok-vision-beta grok-4(?:-[\\w-]+)?
  gpt-4(?:-[\\w-]+) gpt-4.1(?:-[\\w-]+)? gpt-4o(?:-[\\w-]+)? gpt-4.5(?:-[\\w-]+) gpt-5(?:-[\\w-]+)?
  chatgpt-4o(?:-[\\w-]+)? o1(?:-[\\w-]+)? o3(?:-[\\w-]+)? o4(?:-[\\w-]+)? kimi-k2.5 kimi-latest
  kimi-thinking-preview kimi-vl-a3b-thinking(?:-[\\w-]+)? doubao-seed-1[.-][68](?:-[\\w-]+)?
  doubao-seed-code(?:-[\\w-]+)? step-1o(?:.*vision)? step-1v(?:-[\\w-]+)? mistral-large-(2512|latest)
  mistral-medium-(2508|latest) mistral-small-(2506|latest)
`)

/** Text-only models whose names the list above would otherwise catch. */
const TEXT_ONLY: string[] = words(`
  gpt-4-\\d+-preview gpt-4-turbo-preview gpt-4-32k gpt-4-\\d+ o1-mini o3-mini o1-preview AIDC-AI/Marco-o1
`)

const VISION_NAMES = new RegExp(`\\b(?!(?:${TEXT_ONLY.join('|')})\\b)(${SEES_IMAGES.join('|')})\\b`, 'i')

export const GEMINI_IMAGE = ['gemini-2.5-flash-image(?:-[\\w-]+)?', 'gemini-2.0-flash-preview-image-generation']
export const GEMINI_3_PRO_IMAGE = 'gemini-3(?:\\.\\d+)?-pro-image(?:-[\\w-]+)?'

/** Models that edit or improve images they are given. */
export const EDITS_IMAGES = anyPattern([
  'grok-2-image(?:-[\\w-]+)?',
  'qwen-image-edit',
  'gpt-image-1',
  ...GEMINI_IMAGE,
  GEMINI_3_PRO_IMAGE
])

/** Models that accept images, by the user's choice or the name (Doubao: also the display name). */
export const isVisionModel = (m: CapabilityModel | null | undefined): boolean => {
  if (!m || isEmbeddingModel(m) || isRerankModel(m)) return false
  const chosen = capabilityChoice(m, 'vision')
  if (chosen !== undefined) return chosen
  const id = baseId(m)
  return isDoubaoCapabilityModel(m)
    ? VISION_NAMES.test(m.name ?? '') || VISION_NAMES.test(id)
    : VISION_NAMES.test(id) || EDITS_IMAGES.test(id)
}
