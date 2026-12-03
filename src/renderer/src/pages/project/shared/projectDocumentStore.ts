export interface ProjectEditorViewState {
  selection?: {
    anchor: number
    head: number
  }
  scrollLeft?: number
  scrollTop?: number
}

export interface ProjectDocumentReadResult {
  content: string
  encoding?: string
  mtimeMs?: number
  size?: number
  version?: number
}

export interface ProjectTextDocument {
  key: string
  workspaceKey: string
  resourcePath: string
  content: string
  dirty: boolean
  loading: boolean
  error?: string
  version: number
  mtimeMs?: number
  size?: number
  encoding?: string
  lastReadAt: number
  lastAccessedAt: number
  viewState?: ProjectEditorViewState
}

export interface ProjectDocumentStoreOptions {
  maxDocuments?: number
  maxBytes?: number
}

export interface ProjectDocumentReadToken {
  key: string
  requestId: number
}

const DEFAULT_MAX_DOCUMENTS = 64
const DEFAULT_MAX_BYTES = 20 * 1024 * 1024

export function normalizeProjectResourcePath(resourcePath: string): string {
  return resourcePath.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '')
}

export function getProjectDocumentKey(workspaceKey: string, resourcePath: string): string {
  return `${workspaceKey}:${normalizeProjectResourcePath(resourcePath)}`
}

function getTextByteLength(value: string): number {
  return new Blob([value]).size
}

function now(): number {
  return Date.now()
}

export class ProjectDocumentStore {
  private readonly maxDocuments: number
  private readonly maxBytes: number
  private readonly documents = new Map<string, ProjectTextDocument>()
  private readonly activeReadRequests = new Map<string, number>()
  private requestSeq = 0

  constructor(options: ProjectDocumentStoreOptions = {}) {
    this.maxDocuments = options.maxDocuments ?? DEFAULT_MAX_DOCUMENTS
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  }

  get(workspaceKey: string, resourcePath: string): ProjectTextDocument | undefined {
    const key = getProjectDocumentKey(workspaceKey, resourcePath)
    const document = this.documents.get(key)
    if (document) {
      document.lastAccessedAt = now()
    }
    return document
  }

  getByKey(key: string): ProjectTextDocument | undefined {
    const document = this.documents.get(key)
    if (document) {
      document.lastAccessedAt = now()
    }
    return document
  }

  getCachedDocuments(workspaceKey?: string): ProjectTextDocument[] {
    return Array.from(this.documents.values())
      .filter((document) => !workspaceKey || document.workspaceKey === workspaceKey)
      .sort((left, right) => right.lastAccessedAt - left.lastAccessedAt)
  }

  beginRead(workspaceKey: string, resourcePath: string): ProjectDocumentReadToken {
    const key = getProjectDocumentKey(workspaceKey, resourcePath)
    const requestId = ++this.requestSeq
    this.activeReadRequests.set(key, requestId)
    const existing = this.documents.get(key)
    const timestamp = now()

    if (existing) {
      existing.loading = true
      existing.error = undefined
      existing.lastAccessedAt = timestamp
    } else {
      this.documents.set(key, {
        key,
        workspaceKey,
        resourcePath: normalizeProjectResourcePath(resourcePath),
        content: '',
        dirty: false,
        loading: true,
        version: 0,
        lastReadAt: 0,
        lastAccessedAt: timestamp
      })
    }

    return { key, requestId }
  }

  applyRead(token: ProjectDocumentReadToken, result: ProjectDocumentReadResult): ProjectTextDocument | null {
    if (this.activeReadRequests.get(token.key) !== token.requestId) {
      return null
    }

    this.activeReadRequests.delete(token.key)
    const document = this.documents.get(token.key)
    if (!document) {
      return null
    }

    const timestamp = now()
    document.loading = false
    document.error = undefined
    document.lastReadAt = timestamp
    document.lastAccessedAt = timestamp
    document.mtimeMs = result.mtimeMs
    document.size = result.size
    document.encoding = result.encoding
    document.version = result.version ?? document.version + 1

    if (!document.dirty) {
      document.content = result.content
    }

    this.evict()
    return document
  }

  failRead(token: ProjectDocumentReadToken, error: unknown): void {
    if (this.activeReadRequests.get(token.key) !== token.requestId) {
      return
    }

    this.activeReadRequests.delete(token.key)
    const document = this.documents.get(token.key)
    if (!document) {
      return
    }

    document.loading = false
    document.error = error instanceof Error ? error.message : String(error)
  }

  updateContent(workspaceKey: string, resourcePath: string, content: string): ProjectTextDocument {
    const key = getProjectDocumentKey(workspaceKey, resourcePath)
    const timestamp = now()
    const document =
      this.documents.get(key) ??
      ({
        key,
        workspaceKey,
        resourcePath: normalizeProjectResourcePath(resourcePath),
        content: '',
        dirty: false,
        loading: false,
        version: 0,
        lastReadAt: 0,
        lastAccessedAt: timestamp
      } satisfies ProjectTextDocument)

    document.content = content
    document.dirty = true
    document.loading = false
    document.error = undefined
    document.version += 1
    document.lastAccessedAt = timestamp
    this.documents.set(key, document)
    this.evict()
    return document
  }

  markSaved(workspaceKey: string, resourcePath: string, result?: Partial<ProjectDocumentReadResult>): void {
    const document = this.get(workspaceKey, resourcePath)
    if (!document) {
      return
    }
    document.dirty = false
    document.lastReadAt = now()
    document.mtimeMs = result?.mtimeMs ?? document.mtimeMs
    document.size = result?.size ?? document.size
    document.encoding = result?.encoding ?? document.encoding
  }

  saveViewState(workspaceKey: string, resourcePath: string, viewState?: ProjectEditorViewState): void {
    if (!viewState) {
      return
    }
    const document = this.get(workspaceKey, resourcePath)
    if (!document) {
      return
    }
    document.viewState = viewState
  }

  invalidate(workspaceKey: string, resourcePath: string): void {
    const key = getProjectDocumentKey(workspaceKey, resourcePath)
    this.documents.delete(key)
    this.activeReadRequests.delete(key)
  }

  clear(workspaceKey?: string): void {
    if (!workspaceKey) {
      this.documents.clear()
      this.activeReadRequests.clear()
      return
    }

    for (const key of this.documents.keys()) {
      if (key.startsWith(`${workspaceKey}:`)) {
        this.documents.delete(key)
        this.activeReadRequests.delete(key)
      }
    }
  }

  private evict(): void {
    const cleanDocuments = () =>
      Array.from(this.documents.values())
        .filter((document) => !document.dirty && !document.loading)
        .sort((left, right) => left.lastAccessedAt - right.lastAccessedAt)

    while (this.documents.size > this.maxDocuments) {
      const candidate = cleanDocuments()[0]
      if (!candidate) {
        break
      }
      this.documents.delete(candidate.key)
    }

    let totalBytes = Array.from(this.documents.values()).reduce(
      (total, document) => total + getTextByteLength(document.content),
      0
    )

    while (totalBytes > this.maxBytes) {
      const candidate = cleanDocuments()[0]
      if (!candidate) {
        break
      }
      this.documents.delete(candidate.key)
      totalBytes -= getTextByteLength(candidate.content)
    }
  }
}
