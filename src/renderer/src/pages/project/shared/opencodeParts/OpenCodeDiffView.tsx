import { useMemo } from 'react'
import styled from 'styled-components'

/**
 * Renders a unified-diff string the way OpenCode Desktop does: a line-numbered,
 * color-coded hunk view (add/delete/context) instead of EasyIdea's old raw monospace
 * <pre>. Pure/synchronous — no async highlighter — so it stays cheap during streaming.
 */

type DiffLineType = 'add' | 'del' | 'context' | 'hunk' | 'meta'

type DiffLine = {
  type: DiffLineType
  oldNo?: number
  newNo?: number
  text: string
}

export type DiffStats = { additions: number; deletions: number }

const HUNK_HEADER = /^@@\s*-(\d+)(?:,(\d+))?\s*\+(\d+)(?:,(\d+))?\s*@@/

export function parseUnifiedDiff(diff: string): { lines: DiffLine[]; stats: DiffStats } {
  const lines: DiffLine[] = []
  let additions = 0
  let deletions = 0
  let oldNo = 0
  let newNo = 0

  for (const raw of diff.replace(/\r\n/g, '\n').split('\n')) {
    const hunk = HUNK_HEADER.exec(raw)
    if (hunk) {
      oldNo = Number(hunk[1])
      newNo = Number(hunk[3])
      lines.push({ type: 'hunk', text: raw })
      continue
    }

    // File headers / index lines — keep as muted meta, don't count them.
    if (/^(diff |index |---|\+\+\+|new file|deleted file|similarity |rename |Binary )/.test(raw)) {
      lines.push({ type: 'meta', text: raw })
      continue
    }

    if (raw.startsWith('+')) {
      additions += 1
      lines.push({ type: 'add', newNo, text: raw.slice(1) })
      newNo += 1
      continue
    }
    if (raw.startsWith('-')) {
      deletions += 1
      lines.push({ type: 'del', oldNo, text: raw.slice(1) })
      oldNo += 1
      continue
    }
    if (raw.startsWith('\\')) {
      // "\ No newline at end of file"
      lines.push({ type: 'meta', text: raw })
      continue
    }

    const text = raw.startsWith(' ') ? raw.slice(1) : raw
    lines.push({ type: 'context', oldNo, newNo, text })
    oldNo += 1
    newNo += 1
  }

  return { lines, stats: { additions, deletions } }
}

export function diffStats(diff: string): DiffStats {
  return parseUnifiedDiff(diff).stats
}

/** `+N -M` change badge shown on edit/write/patch tool headers (mirrors Desktop's DiffChanges). */
export function DiffChangeBadge({ additions, deletions }: DiffStats) {
  if (!additions && !deletions) {
    return null
  }
  return (
    <BadgeRoot aria-label={`+${additions} -${deletions}`}>
      {additions > 0 ? <Add>+{additions}</Add> : null}
      {deletions > 0 ? <Del>-{deletions}</Del> : null}
    </BadgeRoot>
  )
}

const BadgeRoot = styled.span`
  display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0;
  font-family: var(--font-family-mono, ui-monospace, monospace); font-size: 11px; font-weight: 600;
  line-height: 1;
`

const Add = styled.span`
  color: var(--color-success, #22c55e);
`

const Del = styled.span`
  color: var(--color-error);
`

export default function OpenCodeDiffView({ diff }: { diff: string }) {
  const { lines } = useMemo(() => parseUnifiedDiff(diff), [diff])

  return (
    <DiffContainer>
      <DiffTable>
        <tbody>
          {lines.map((line, index) => (
            <DiffRow key={index} $type={line.type}>
              <Gutter $type={line.type}>{line.type === 'add' ? '' : (line.oldNo ?? '')}</Gutter>
              <Gutter $type={line.type}>{line.type === 'del' ? '' : (line.newNo ?? '')}</Gutter>
              <Sign $type={line.type}>{line.type === 'add' ? '+' : line.type === 'del' ? '-' : ''}</Sign>
              <Code $type={line.type}>{line.text === '' ? ' ' : line.text}</Code>
            </DiffRow>
          ))}
        </tbody>
      </DiffTable>
    </DiffContainer>
  )
}

const DiffContainer = styled.div`
  max-height: 360px; overflow: auto; border-radius: 6px; border: 1px solid var(--color-border);
  background: var(--color-bg-3);
`

const DiffTable = styled.table`
  width: 100%; border-collapse: collapse;
  font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 11px;
  line-height: 1.5;
`

function rowBackground($type: DiffLineType): string {
  if ($type === 'add') return 'color-mix(in srgb, var(--color-success, #22c55e) 14%, transparent)'
  if ($type === 'del') return 'color-mix(in srgb, var(--color-error) 13%, transparent)'
  if ($type === 'hunk') return 'color-mix(in srgb, var(--color-primary) 9%, transparent)'
  return 'transparent'
}

const DiffRow = styled.tr<{ $type: DiffLineType }>`
  background: ${({ $type }) => rowBackground($type)};
`

const Gutter = styled.td<{ $type: DiffLineType }>`
  width: 1%; white-space: nowrap; padding: 0 6px; text-align: right; user-select: none;
  color: var(--color-text-3);
  border-right: 1px solid color-mix(in srgb, var(--color-border) 60%, transparent);
  opacity: ${({ $type }) => ($type === 'hunk' || $type === 'meta' ? 0.5 : 0.85)};
`

const Sign = styled.td<{ $type: DiffLineType }>`
  width: 1%; padding: 0 4px 0 8px; text-align: center; user-select: none; font-weight: 700;
  color: ${({ $type }) =>
    $type === 'add' ? 'var(--color-success, #22c55e)' : $type === 'del' ? 'var(--color-error)' : 'transparent'};
`

const Code = styled.td<{ $type: DiffLineType }>`
  width: 100%; padding: 0 10px 0 2px; white-space: pre-wrap; word-break: break-word;
  color: ${({ $type }) =>
    $type === 'hunk' ? 'var(--color-primary)' : $type === 'meta' ? 'var(--color-text-3)' : 'var(--color-text-1)'};
`
