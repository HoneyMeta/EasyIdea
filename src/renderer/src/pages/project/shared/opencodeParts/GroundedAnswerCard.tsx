import { openReferenceCitation } from '@renderer/services/ReferenceCitationNavigation'
import type { ReferenceQaCitation, ReferenceQaSentence } from '@renderer/services/referenceLibraryQaCore'
import { Tooltip } from 'antd'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import type { OpenCodeToolMessagePart } from '../../plan-mode/openCodeMessageParts'
import { toText } from './utils'

export interface GroundedAnswerPayload {
  question: string
  answerMarkdown: string
  sentences: ReferenceQaSentence[]
  citations: ReferenceQaCitation[]
  uncitedSentences: string[]
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim()
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed = JSON.parse(trimmed.slice(start, end + 1))
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** 从 references_grounded_answer 的工具输出里取出答案；失败或格式不对时返回 null */
export function parseGroundedAnswerOutput(part: OpenCodeToolMessagePart): GroundedAnswerPayload | null {
  if (part.status !== 'done') return null
  const record =
    part.output && typeof part.output === 'object' && !Array.isArray(part.output)
      ? (part.output as Record<string, unknown>)
      : parseJsonObject(toText(part.output))
  if (!record || record.success !== true || !Array.isArray(record.sentences) || !Array.isArray(record.citations)) {
    return null
  }
  return {
    question: String(record.question || ''),
    answerMarkdown: String(record.answerMarkdown || ''),
    sentences: record.sentences as ReferenceQaSentence[],
    citations: record.citations as ReferenceQaCitation[],
    uncitedSentences: Array.isArray(record.uncitedSentences) ? (record.uncitedSentences as string[]) : []
  }
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/^#{1,6}\s+/, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
}

export default function GroundedAnswerCard({ payload }: { payload: GroundedAnswerPayload }) {
  const { t } = useTranslation()
  const citationById = useMemo(
    () => new Map(payload.citations.map((citation) => [citation.citationId, citation])),
    [payload.citations]
  )

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(payload.answerMarkdown)
      window.toast.success(t('common.copied'))
    } catch {
      window.toast.error(t('moduleChat.groundedAnswer.copyFailed'))
    }
  }

  const handleOpen = async (citation: ReferenceQaCitation) => {
    const opened = await openReferenceCitation({
      projectId: citation.projectId,
      referenceId: citation.referenceId,
      blockId: citation.blockId
    })
    if (!opened) {
      window.toast.error(t('moduleChat.groundedAnswer.openFailed'))
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('moduleChat.groundedAnswer.title')}</CardTitle>
        <CopyButton type="button" onClick={() => void handleCopy()}>
          {t('moduleChat.groundedAnswer.copy')}
        </CopyButton>
      </CardHeader>
      {payload.question ? <Question>{payload.question}</Question> : null}
      <Body>
        {payload.sentences.map((sentence, index) => (
          <Sentence key={`${index}-${sentence.text.slice(0, 16)}`} $support={sentence.support}>
            {stripInlineMarkdown(sentence.text)}
            {sentence.citationIds.map((citationId) => {
              const citation = citationById.get(citationId)
              if (!citation) return null
              return (
                <Tooltip
                  key={citationId}
                  title={
                    <TooltipBody>
                      <strong>{citation.title}</strong>
                      {citation.summary ? <div>{citation.summary}</div> : null}
                      <TooltipExcerpt>{citation.excerpt}</TooltipExcerpt>
                      <div>{t('moduleChat.groundedAnswer.clickToOpen')}</div>
                    </TooltipBody>
                  }>
                  <CitationChip type="button" onClick={() => void handleOpen(citation)}>
                    {citation.label.replace(/^\[|\]$/g, '')}
                  </CitationChip>
                </Tooltip>
              )
            })}
            {sentence.support === 'uncited' ? (
              <UncitedMark>{t('moduleChat.groundedAnswer.uncited')}</UncitedMark>
            ) : null}{' '}
          </Sentence>
        ))}
      </Body>
      {payload.citations.length > 0 ? (
        <SourceList>
          <SourceTitle>{t('moduleChat.groundedAnswer.sources', { count: payload.citations.length })}</SourceTitle>
          {payload.citations.map((citation) => (
            <SourceRow key={citation.citationId} type="button" onClick={() => void handleOpen(citation)}>
              <SourceLabel>{citation.label}</SourceLabel>
              <SourceText>{citation.title}</SourceText>
            </SourceRow>
          ))}
        </SourceList>
      ) : null}
    </Card>
  )
}

const Card = styled.div`
  display: flex; flex-direction: column; gap: 8px; margin: 6px 0; padding: 10px 12px;
  border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-background);
`

const CardHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
`

const CardTitle = styled.div`
  font-size: 12px; font-weight: 600; color: var(--color-text-2);
`

const CopyButton = styled.button`
  border: none; background: transparent; color: var(--color-primary); font-size: 12px; cursor: pointer;
  padding: 0;
`

const Question = styled.div`
  font-size: 13px; font-weight: 600; color: var(--color-text-1);
`

const Body = styled.div`
  font-size: 13px; line-height: 1.8; color: var(--color-text-1);
`

const Sentence = styled.div<{ $support: ReferenceQaSentence['support'] }>`
  color: ${({ $support }) => ($support === 'not_found' ? 'var(--color-text-3)' : 'var(--color-text-1)')};
`

const CitationChip = styled.button`
  display: inline-block; margin-left: 4px; padding: 0 6px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 40%, transparent); border-radius: 999px;
  background: color-mix(in srgb, var(--color-primary) 10%, transparent); color: var(--color-primary);
  font-size: 11px; line-height: 18px; cursor: pointer;

  &:hover { background: color-mix(in srgb, var(--color-primary) 20%, transparent); }
`

const UncitedMark = styled.span`
  margin-left: 4px; font-size: 11px; color: var(--color-warning, #d97706);
`

const TooltipBody = styled.div`
  display: flex; flex-direction: column; gap: 4px; max-width: 360px; font-size: 12px;
`

const TooltipExcerpt = styled.div`
  opacity: 0.85;
`

const SourceList = styled.div`
  display: flex; flex-direction: column; gap: 2px; padding-top: 6px;
  border-top: 1px dashed var(--color-border);
`

const SourceTitle = styled.div`
  font-size: 11px; color: var(--color-text-3);
`

const SourceRow = styled.button`
  display: flex; gap: 6px; align-items: baseline; border: none; background: transparent; padding: 2px 0;
  text-align: left; cursor: pointer; font-size: 12px;

  &:hover span:last-child { text-decoration: underline; }
`

const SourceLabel = styled.span`
  flex-shrink: 0; color: var(--color-primary);
`

const SourceText = styled.span`
  color: var(--color-text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
`
