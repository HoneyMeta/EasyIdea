const DOCX_SIZE_MB = 1024 * 1024

export const DOCX_INLINE_OPEN_CONFIRM_BYTES = 50 * DOCX_SIZE_MB
export const DOCX_INLINE_OPEN_PROTECTION_BYTES = 120 * DOCX_SIZE_MB
export const DOCX_INLINE_OPEN_WARN_BYTES = DOCX_INLINE_OPEN_CONFIRM_BYTES

export function isDocxLargeForInlineOpen(size: number | null | undefined): boolean {
  return typeof size === 'number' && size >= DOCX_INLINE_OPEN_WARN_BYTES
}

export function isDocxProtectedForInlineOpen(size: number | null | undefined): boolean {
  return typeof size === 'number' && size >= DOCX_INLINE_OPEN_PROTECTION_BYTES
}

export function formatDocxByteSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return ''
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  return `${value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`
}
