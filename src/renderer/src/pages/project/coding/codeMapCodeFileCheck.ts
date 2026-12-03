import { isCodeGraphCodeFilePath, isCodeGraphIgnoredPath, normalizeCodeGraphRulePath } from '@shared/codeGraphFileRules'

export const CODE_MAP_CODE_FILE_SCAN_LIMIT = 20000

export function isCodeMapCodeFileCandidate(filePath: string): boolean {
  const normalized = normalizeCodeGraphRulePath(filePath)
  return Boolean(normalized) && !isCodeGraphIgnoredPath(normalized) && isCodeGraphCodeFilePath(normalized)
}

export function hasCodeMapCodeFileCandidate(filePaths: string[]): boolean {
  return filePaths.some(isCodeMapCodeFileCandidate)
}
