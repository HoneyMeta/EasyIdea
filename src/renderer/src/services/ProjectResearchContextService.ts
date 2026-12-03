import type { Project } from '@renderer/types/easyidea'

export type ProjectResearchContextInput =
  | Pick<Project, 'name' | 'description' | 'major' | 'researchDirection'>
  | null
  | undefined

export type ProjectResearchContext = {
  name: string
  major: string
  researchDirection: string
  legacyDescription: string
  displayText: string
  promptText: string
  discoveryQuery: string
}

function normalizeText(value?: string | null): string {
  return String(value || '').trim()
}

function dedupeText(values: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []

  for (const value of values) {
    const normalized = normalizeText(value)
    if (!normalized) {
      continue
    }

    const key = normalized.toLowerCase()
    if (seen.has(key)) {
      continue
    }

    seen.add(key)
    result.push(normalized)
  }

  return result
}

export function buildLegacyProjectDescriptionFromResearch(input: ProjectResearchContextInput): string {
  const major = normalizeText(input?.major)
  const researchDirection = normalizeText(input?.researchDirection)
  const parts = [major ? `专业：${major}` : '', researchDirection ? `研究方向：${researchDirection}` : ''].filter(
    Boolean
  )
  return parts.join('；')
}

export function buildProjectResearchContext(input: ProjectResearchContextInput): ProjectResearchContext {
  const name = normalizeText(input?.name)
  const major = normalizeText(input?.major)
  const researchDirection = normalizeText(input?.researchDirection)
  const legacyDescription = normalizeText(input?.description)

  const displayText =
    dedupeText([
      researchDirection,
      major ? `专业：${major}` : '',
      name && name !== researchDirection ? `项目：${name}` : '',
      !researchDirection && !major ? legacyDescription : ''
    ]).join(' · ') ||
    name ||
    legacyDescription ||
    '未设置研究上下文'

  const promptText = [
    name ? `项目名称：${name}` : '',
    major ? `专业：${major}` : '',
    researchDirection ? `研究方向：${researchDirection}` : '',
    legacyDescription ? `补充描述：${legacyDescription}` : ''
  ]
    .filter(Boolean)
    .join('\n')

  const discoveryQuery = dedupeText([major, researchDirection, name, legacyDescription]).join(' ')

  return {
    name,
    major,
    researchDirection,
    legacyDescription,
    displayText,
    promptText,
    discoveryQuery
  }
}
