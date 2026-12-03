export type {
  ProjectDocumentReadToken as CodingDocumentReadToken,
  ProjectDocumentStoreOptions as CodingDocumentStoreOptions,
  ProjectEditorViewState as CodingEditorViewState,
  ProjectTextDocument as CodingTextDocument,
  ProjectDocumentReadResult as CodingTextDocumentReadResult
} from '../shared/projectDocumentStore'
export {
  ProjectDocumentStore as CodingDocumentStore,
  getProjectDocumentKey as getCodingDocumentKey,
  normalizeProjectResourcePath as normalizeCodingResourcePath
} from '../shared/projectDocumentStore'
