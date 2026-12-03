/** Error raised by engine APIs. `code` is stable and machine-readable. */
export class DocxError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly details?: Record<string, unknown>
  ) {
    super(message)
    this.name = 'DocxError'
  }
}
