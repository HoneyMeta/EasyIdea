export type OfficeTextPreview = {
  length: number
  text: string
  truncated: boolean
}

export type OfficeDocxBlock =
  | {
      level?: number
      text: string
      type: 'heading'
    }
  | {
      /** 引用段落（如审稿意见原文）：斜体并左缩进 */
      quote?: boolean
      text: string
      type: 'paragraph'
    }
  | {
      rows: string[][]
      type: 'table'
    }
  | {
      type: 'pageBreak'
    }

export type OfficePptxSlideInput = {
  backgroundColor?: string
  bullets?: string[]
  notes?: string
  subtitle?: string
  title?: string
}

export type OfficeXlsxCellInput = {
  cell: string
  formula?: string
  value?: boolean | number | string | null
}

export type OfficeXlsxSheetInput = {
  cells?: OfficeXlsxCellInput[]
  data?: Array<Record<string, unknown>> | unknown[][]
  name: string
}

export type OfficeDocxReadRequest = {
  filePath: string
  maxChars?: number
}

export type OfficeDocxCreateRequest = {
  blocks?: OfficeDocxBlock[]
  markdown?: string
  outputPath: string
  paragraphs?: string[]
  title?: string
}

export type OfficeDocxReplaceTextRequest = {
  inputPath: string
  outputPath?: string
  replacements: Array<{
    find: string
    replace: string
  }>
}

export type OfficePdfReadRequest = {
  filePath: string
  maxChars?: number
}

export type OfficePdfTransformOperation = 'extract' | 'merge' | 'rotate' | 'split'

export type OfficePdfTransformRequest = {
  inputPath?: string
  inputPaths?: string[]
  operation: OfficePdfTransformOperation
  outputDirectory?: string
  outputPath?: string
  outputPrefix?: string
  pages?: Array<number | string> | string
  rotationDegrees?: number
}

export type OfficePptxReadRequest = {
  filePath: string
  maxChars?: number
}

export type OfficePptxCreateRequest = {
  author?: string
  outputPath: string
  slides: OfficePptxSlideInput[]
  title?: string
}

export type OfficeXlsxReadRequest = {
  filePath: string
  maxRows?: number
}

export type OfficeXlsxWriteRequest = {
  outputPath: string
  sheets: OfficeXlsxSheetInput[]
}

export type OfficeXlsxValidateRequest = {
  attemptRecalc?: boolean
  filePath: string
}

export type OfficeToolResult = Record<string, unknown>
