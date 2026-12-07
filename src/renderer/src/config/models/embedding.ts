/**
 * Embedding and rerank models, by the user's choice or the name. The rule is shared with the main process
 * (the vision rule depends on it): see @shared/config/modelCapabilities.
 */
export { isEmbeddingModel, isRerankModel } from '@shared/config/modelCapabilities'
