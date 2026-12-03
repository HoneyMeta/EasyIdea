/** Props every diagram preview of a code block takes. */
export interface DiagramPreviewProps {
  /** The diagram source from the code block. */
  children: string
  /** Shows the pan/zoom pad. */
  enableToolbar?: boolean
  ref?: React.RefObject<DiagramPreviewHandle | null>
}

/** What the code-block toolbar can ask a preview to do with its drawing. */
export interface DiagramPreviewHandle {
  copy(): Promise<void>
  download(format: 'svg' | 'png'): Promise<void>
}
