import type { PdfAnnotationApplyContext } from '@shared/writingPdfPreview'

export interface WritingWorkspaceFocusRequest {
  projectId: string
  /** '' = no preference: open in whichever writing item is (or becomes) active. */
  itemId: string
  /**
   * Opening a file from outside (Explorer "Open with", "加入项目"): keep the current writing item when
   * it already has tabs open instead of switching items, which would close them (see
   * resolveWritingFocusItemId).
   */
  preferCurrentItem?: boolean
  filePath?: string | null
  pdfPath?: string | null
  showPdfPreview?: boolean
  showCompileLog?: boolean
  assistantInput?: string | null
  assistantInternalSystemPrompt?: string | null
  assistantAutoSend?: boolean
  assistantMode?: 'vibe' | 'plan'
  lineNumber?: number | null
  pdfAnnotationApply?: PdfAnnotationApplyContext | null
  focusMainWindow?: boolean
}

type WritingWorkspaceFocusListener = (request: WritingWorkspaceFocusRequest) => void

class WritingWorkspaceFocusService {
  private pendingRequest: WritingWorkspaceFocusRequest | null = null

  private listeners = new Set<WritingWorkspaceFocusListener>()

  requestFocus(request: WritingWorkspaceFocusRequest) {
    this.pendingRequest = request
    for (const listener of this.listeners) {
      listener(request)
    }
  }

  subscribe(listener: WritingWorkspaceFocusListener) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  consume(projectId?: string | null): WritingWorkspaceFocusRequest | null {
    if (!this.pendingRequest) return null
    if (projectId && this.pendingRequest.projectId !== projectId) return null
    const request = this.pendingRequest
    this.pendingRequest = null
    return request
  }
}

export default new WritingWorkspaceFocusService()
