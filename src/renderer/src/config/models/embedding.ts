import type { Model } from '@renderer/types'

import { anyPattern, baseId, isDoubaoModel, userChoice } from './matching'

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

export const isRerankModel = (m: Model): boolean => userChoice(m, 'rerank') ?? RERANK_NAMES.test(baseId(m))

/**
 * Embedding models, by the user's choice or the name. Rerank models and Anthropic's models never
 * are; Doubao names its embedding endpoints only in the display name.
 */
export const isEmbeddingModel = (m: Model): boolean => {
  if (!m || isRerankModel(m)) return false
  const chosen = userChoice(m, 'embedding')
  if (chosen !== undefined) return chosen
  if (m.provider === 'anthropic') return false
  return EMBEDDING_NAMES.test(isDoubaoModel(m) ? m.name : baseId(m))
}
