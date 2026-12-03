export const SUPPORTED_CODING_RUNNER_EXTENSIONS = ['.py', '.js', '.ts', '.sh', '.ps1'] as const

export type CodingRunnerExtension = (typeof SUPPORTED_CODING_RUNNER_EXTENSIONS)[number]

export function getCodingRunnerExtension(fileNameOrPath?: string | null): CodingRunnerExtension | null {
  if (!fileNameOrPath) {
    return null
  }

  const normalized = fileNameOrPath.toLowerCase()
  return SUPPORTED_CODING_RUNNER_EXTENSIONS.find((extension) => normalized.endsWith(extension)) ?? null
}
