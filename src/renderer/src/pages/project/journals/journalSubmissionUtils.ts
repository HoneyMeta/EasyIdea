import type { Author, JournalSubmissionArtifactRef } from '@renderer/types/easyidea'
import type { NotesTreeNode } from '@renderer/types/note'

export function buildSubmissionBingQuery(journalName: string): string {
  return `${journalName} official site submission`
}

export function flattenNotesTree(nodes: NotesTreeNode[] = []): NotesTreeNode[] {
  const flattened: NotesTreeNode[] = []

  const visit = (items: NotesTreeNode[]) => {
    items.forEach((item) => {
      flattened.push(item)
      if (item.children?.length) {
        visit(item.children)
      }
    })
  }

  visit(nodes)
  return flattened
}

export function pickCorrespondingAuthor(authors: Author[] = [], fallback?: Partial<Author>): Partial<Author> | null {
  if (fallback?.name || fallback?.email || fallback?.affiliation || fallback?.country) {
    return fallback
  }
  if (!authors.length) {
    return null
  }

  const sorted = [...authors].sort((left, right) => left.orderIndex - right.orderIndex)
  return sorted.find((item) => item.isCorresponding) || sorted.find((item) => item.isSelf) || sorted[0] || null
}

function getArtifactUpdatedAt(artifact?: JournalSubmissionArtifactRef | null): number {
  return artifact?.updatedAt ? new Date(artifact.updatedAt).getTime() : 0
}

export function pickLatestArtifact(
  nodes: NotesTreeNode[],
  matcher: (node: NotesTreeNode) => boolean,
  label: string,
  source: JournalSubmissionArtifactRef['source']
): JournalSubmissionArtifactRef | null {
  const files = flattenNotesTree(nodes)
    .filter((node) => node.type === 'file')
    .filter(matcher)
    .map<JournalSubmissionArtifactRef>((node) => ({
      label,
      path: node.externalPath,
      source,
      updatedAt: node.updatedAt
    }))
    .sort((left, right) => getArtifactUpdatedAt(right) - getArtifactUpdatedAt(left))

  return files[0] || null
}

export function normalizeSubmissionErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error || '')
  if (!raw) {
    return '\u6295\u7a3f\u81ea\u52a8\u5316\u6267\u884c\u5931\u8d25'
  }

  return raw
    .replace(/^Error invoking remote method\s+'[^']+'\s*:\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim()
}

function trimSubmissionErrorText(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text
  }
  return `${text.slice(0, maxLength)}…`
}

export function buildSubmissionErrorDetail(error: unknown, maxLength: number = 1200): string | undefined {
  const normalizedMessage = normalizeSubmissionErrorMessage(error)

  if (error instanceof Error) {
    const detail = (error.stack || error.message || '').replace(/\r\n/g, '\n').trim()
    if (!detail) {
      return undefined
    }

    const trimmed = trimSubmissionErrorText(detail, maxLength)
    return trimmed === normalizedMessage ? undefined : trimmed
  }

  if (error && typeof error === 'object') {
    try {
      const detail = JSON.stringify(error, null, 2)?.trim()
      if (!detail) {
        return undefined
      }

      const trimmed = trimSubmissionErrorText(detail, maxLength)
      return trimmed === normalizedMessage ? undefined : trimmed
    } catch {
      return undefined
    }
  }

  const detail = String(error || '').trim()
  if (!detail || detail === normalizedMessage) {
    return undefined
  }

  return trimSubmissionErrorText(detail, maxLength)
}
