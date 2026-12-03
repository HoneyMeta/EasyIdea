import { ArrowSquareOut, CaretDown, FileCode } from '@phosphor-icons/react'
import type { OpenCodeReview, OpenCodeReviewDiff } from '@renderer/utils/opencodeMessageParts'
import { getOpenCodeReviewPatchStartLine } from '@renderer/utils/openCodeReviewNavigation'
import { formatPatch, structuredPatch } from 'diff'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

function getPatchText(diff: OpenCodeReviewDiff): string {
  if (diff.patch?.trim()) {
    return diff.patch
  }

  if (typeof diff.before !== 'string' && typeof diff.after !== 'string') {
    return ''
  }

  return formatPatch(structuredPatch(diff.file, diff.file, diff.before || '', diff.after || '', '', '', { context: 3 }))
}

function getStatusLabel(status: OpenCodeReviewDiff['status'], t: (key: string) => string) {
  switch (status) {
    case 'added':
      return t('home.opencode_review.status.added')
    case 'deleted':
      return t('home.opencode_review.status.deleted')
    default:
      return t('home.opencode_review.status.modified')
  }
}

function getLineKind(line: string): 'add' | 'remove' | 'meta' | 'context' {
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@') || line.startsWith('diff --git')) {
    return 'meta'
  }
  if (line.startsWith('+')) {
    return 'add'
  }
  if (line.startsWith('-')) {
    return 'remove'
  }
  return 'context'
}

type OpenCodeReviewBlockProps = {
  onViewFile?: (diff: OpenCodeReviewDiff, lineNumber?: number) => void | Promise<void>
  review?: OpenCodeReview
  summaryPrefix?: string
  variant?: 'inline' | 'summary'
}

export default function OpenCodeReviewBlock({
  onViewFile,
  review,
  summaryPrefix,
  variant = 'inline'
}: OpenCodeReviewBlockProps) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const [openFiles, setOpenFiles] = useState<Set<string>>(() => new Set())
  const diffs = useMemo(() => review?.diffs || [], [review?.diffs])

  const summary = useMemo(
    () => ({
      additions: diffs.reduce((sum, diff) => sum + diff.additions, 0),
      deletions: diffs.reduce((sum, diff) => sum + diff.deletions, 0),
      files: diffs.length
    }),
    [diffs]
  )

  if (diffs.length === 0) {
    return null
  }

  const toggleFile = (file: string) => {
    setOpenFiles((current) => {
      const next = new Set(current)
      if (next.has(file)) {
        next.delete(file)
      } else {
        next.add(file)
      }
      return next
    })
  }

  const fileSummaryBase = t('home.opencode_review.files_changed', { num: summary.files })
  const fileSummary = summaryPrefix ? `${summaryPrefix} · ${fileSummaryBase}` : fileSummaryBase

  return (
    <ReviewContainer $variant={variant} data-testid="open-code-review-block">
      <SummaryButton
        $variant={variant}
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}>
        <SummaryLeft>
          <IconBadge $variant={variant}>
            <FileCode size={15} />
          </IconBadge>
          <SummaryText>
            <strong>{fileSummary}</strong>
            {variant === 'summary' ? <SummaryHint>{t('home.opencode_review.round_summary')}</SummaryHint> : null}
          </SummaryText>
        </SummaryLeft>
        <SummaryStats>
          <AdditionText>+{summary.additions}</AdditionText>
          <DeletionText>-{summary.deletions}</DeletionText>
          <Chevron $open={expanded} size={14} />
        </SummaryStats>
      </SummaryButton>

      {expanded && (
        <FileList>
          {diffs.map((diff) => {
            const patch = getPatchText(diff)
            const fileOpen = openFiles.has(diff.file)
            return (
              <FileBlock key={diff.file}>
                <FileHeader>
                  <FileButton type="button" onClick={() => toggleFile(diff.file)} aria-expanded={fileOpen}>
                    <FileTitle>
                      <Chevron $open={fileOpen} size={13} />
                      <FilePath title={diff.file}>{diff.file}</FilePath>
                    </FileTitle>
                    <FileStats>
                      <Status>{getStatusLabel(diff.status, t)}</Status>
                      <AdditionText>+{diff.additions}</AdditionText>
                      <DeletionText>-{diff.deletions}</DeletionText>
                    </FileStats>
                  </FileButton>
                  {onViewFile && (
                    <ViewFileButton
                      type="button"
                      aria-label={t('home.opencode_review.open_file')}
                      data-slot="session-review-view-button"
                      title={t('home.opencode_review.open_file')}
                      onClick={(event) => {
                        event.stopPropagation()
                        void onViewFile(diff, getOpenCodeReviewPatchStartLine(diff))
                      }}>
                      <ArrowSquareOut size={14} />
                    </ViewFileButton>
                  )}
                </FileHeader>
                {fileOpen && (
                  <Patch>
                    {patch ? (
                      patch.split('\n').map((line, index) => (
                        <PatchLine key={`${diff.file}-${index}`} $kind={getLineKind(line)}>
                          {line || ' '}
                        </PatchLine>
                      ))
                    ) : (
                      <EmptyPatch>{t('home.opencode_review.no_diff')}</EmptyPatch>
                    )}
                  </Patch>
                )}
              </FileBlock>
            )
          })}
        </FileList>
      )}
    </ReviewContainer>
  )
}

const ReviewContainer = styled.div<{ $variant: 'inline' | 'summary' }>`
  margin-top: ${({ $variant }) => ($variant === 'summary' ? '12px' : '8px')};
  overflow: hidden;
  border: 1px solid
    ${({ $variant }) =>
      $variant === 'summary'
        ? 'color-mix(in srgb, var(--color-primary) 28%, var(--color-border))'
        : 'var(--color-border)'};
  border-left: 3px solid
    ${({ $variant }) =>
      $variant === 'summary'
        ? 'color-mix(in srgb, var(--color-primary) 52%, var(--color-border))'
        : 'color-mix(in srgb, var(--color-success) 42%, var(--color-border))'};
  border-radius: 8px;
  background: ${({ $variant }) =>
    $variant === 'summary'
      ? 'color-mix(in srgb, var(--color-primary) 5%, var(--color-background))'
      : 'var(--color-background)'};
  box-shadow: ${({ $variant }) =>
    $variant === 'summary' ? '0 1px 0 rgba(0, 0, 0, 0.02), 0 10px 28px rgba(0, 0, 0, 0.04)' : 'none'};
`

const SummaryButton = styled.button<{ $variant: 'inline' | 'summary' }>`
  display: flex; width: 100%; align-items: center; justify-content: space-between; gap: 12px; border: 0;
  background: transparent; color: var(--color-text); cursor: pointer;
  padding: ${({ $variant }) => ($variant === 'summary' ? '12px 13px' : '9px 11px')};
  text-align: left;

  &:hover {
    background: ${({ $variant }) =>
      $variant === 'summary'
        ? 'color-mix(in srgb, var(--color-primary) 6%, var(--color-background-soft))'
        : 'var(--color-background-soft)'};
  }
`

const SummaryLeft = styled.span`
  display: inline-flex; min-width: 0; align-items: center; gap: 8px;
`

const SummaryText = styled.span`
  display: inline-flex; min-width: 0; flex-direction: column; gap: 2px; font-size: 13px;
`

const SummaryStats = styled.span`
  display: inline-flex; flex-shrink: 0; align-items: center; gap: 8px; font-size: 12px;
`

const Chevron = styled(CaretDown)<{ $open: boolean }>`
  flex-shrink: 0;
  transform: rotate(${({ $open }) => ($open ? 0 : -90)}deg);
  transition: transform 120ms ease;
`

const IconBadge = styled.span<{ $variant: 'inline' | 'summary' }>`
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; width: 24px;
  height: 24px; border-radius: 6px;
  background: ${({ $variant }) =>
    $variant === 'summary'
      ? 'color-mix(in srgb, var(--color-primary) 12%, var(--color-background))'
      : 'color-mix(in srgb, var(--color-border) 18%, var(--color-background))'};
  color: ${({ $variant }) => ($variant === 'summary' ? 'var(--color-primary)' : 'var(--color-text-2)')};
`

const SummaryHint = styled.span`
  color: var(--color-text-3); font-size: 11px; line-height: 1.2;
`

const FileList = styled.div`
  border-top: 1px solid var(--color-border);
`

const FileBlock = styled.div`
  &:not(:last-child) {
    border-bottom: 1px solid var(--color-border);
  }
`

const FileHeader = styled.div`
  display: flex; align-items: stretch; background: transparent;

  &:hover {
    background: var(--color-background-soft);
  }
`

const FileButton = styled.button`
  display: flex; min-width: 0; flex: 1; align-items: center; justify-content: space-between; gap: 12px;
  border: 0; background: transparent; color: var(--color-text); cursor: pointer; padding: 8px 11px;
  text-align: left;

  &:hover {
    background: transparent;
  }
`

const ViewFileButton = styled.button`
  display: inline-flex; width: 34px; flex-shrink: 0; align-items: center; justify-content: center; border: 0;
  border-left: 1px solid transparent; background: transparent; color: var(--color-text-3); cursor: pointer;

  &:hover {
    border-left-color: var(--color-border); color: var(--color-text);
  }
`

const FileTitle = styled.span`
  display: inline-flex; min-width: 0; align-items: center; gap: 6px;
`

const FilePath = styled.span`
  overflow-wrap: anywhere; font-family: var(--font-family-mono, monospace); font-size: 12px;
`

const FileStats = styled.span`
  display: inline-flex; flex-shrink: 0; align-items: center; gap: 7px; font-size: 11px;
`

const Status = styled.span`
  color: var(--color-text-3);
`

const AdditionText = styled.span`
  color: #22863a;
`

const DeletionText = styled.span`
  color: #cb2431;
`

const Patch = styled.pre`
  margin: 0; overflow-x: auto; background: var(--color-background-soft);
  border-top: 1px solid var(--color-border); font-family: var(--font-family-mono, monospace); font-size: 11px;
  line-height: 1.55;
`

const PatchLine = styled.div<{ $kind: 'add' | 'remove' | 'meta' | 'context' }>`
  min-width: max-content; padding: 0 11px; white-space: pre;
  color: ${({ $kind }) =>
    $kind === 'add'
      ? '#22863a'
      : $kind === 'remove'
        ? '#cb2431'
        : $kind === 'meta'
          ? 'var(--color-text-3)'
          : 'var(--color-text)'};
  background: ${({ $kind }) =>
    $kind === 'add' ? 'rgba(82, 196, 26, 0.1)' : $kind === 'remove' ? 'rgba(255, 77, 79, 0.1)' : 'transparent'};
`

const EmptyPatch = styled.div`
  padding: 10px 11px; color: var(--color-text-3);
`
