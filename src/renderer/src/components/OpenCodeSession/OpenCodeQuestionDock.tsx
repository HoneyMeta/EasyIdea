import { CaretDown, CaretUp } from '@phosphor-icons/react'
import {
  type OpenCodeQuestionOption,
  type OpenCodeQuestionPrompt,
  type OpenCodeSessionQuestionRequest,
  PLAN_DECISION_CUSTOM_LABEL
} from '@renderer/store/openCodeSessionRequests'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

type Props = {
  disabled?: boolean
  onReject: () => void | Promise<void>
  onSubmit: (answers: string[][]) => void | Promise<void>
  queueLength?: number
  queuePosition?: number
  request: OpenCodeSessionQuestionRequest
  submitting?: boolean
}

const CUSTOM_LABEL_PATTERN = /(自定义|custom|other)/i
const RECOMMENDED_LABEL_PATTERN = /(推荐|recommended)/i

function isCustomOption(label?: string) {
  return CUSTOM_LABEL_PATTERN.test(String(label || ''))
}

function isRecommendedOption(label?: string) {
  return RECOMMENDED_LABEL_PATTERN.test(String(label || ''))
}

function sanitizeOptionLabel(label: string) {
  return label
    .replace(/\brecommended\b/gi, '')
    .replace(/推荐/g, '')
    .replace(/[()（）]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function buildDisplayPrompt(prompt: OpenCodeQuestionPrompt, customDescription: string): OpenCodeQuestionPrompt {
  const options = prompt.options || []
  if (options.length === 0 || options.some((option) => isCustomOption(option.label))) {
    return prompt
  }

  const customOption: OpenCodeQuestionOption = {
    label: PLAN_DECISION_CUSTOM_LABEL,
    description: customDescription
  }

  return {
    ...prompt,
    options: [...options, customOption]
  }
}

export default function OpenCodeQuestionDock({
  disabled = false,
  onReject,
  onSubmit,
  queueLength = 1,
  queuePosition = 1,
  request,
  submitting = false
}: Props) {
  const { t } = useTranslation()
  const prompts = useMemo(
    () =>
      (request.questions || []).map((prompt) =>
        buildDisplayPrompt(prompt, t('opencode.questionDock.customOptionDescription'))
      ),
    [request.questions, t]
  )
  const [answers, setAnswers] = useState<string[][]>([])
  const [collapsed, setCollapsed] = useState(false)
  const [customInputs, setCustomInputs] = useState<string[]>([])
  const [localSubmitting, setLocalSubmitting] = useState(false)
  const [pendingFocusIndex, setPendingFocusIndex] = useState<number | null>(null)
  const customInputRefs = useRef<Array<HTMLTextAreaElement | null>>([])
  const submittingRef = useRef(false)
  const busy = disabled || submitting || localSubmitting

  const compactSummaryQuestion = prompts[0]?.question || t('opencode.questionDock.title')
  const compactSummaryOptions = prompts.length === 1 ? prompts[0]?.options || [] : []
  const compactCustomOption = compactSummaryOptions.find((option) => isCustomOption(option.label))
  const compactQuickOptions = compactSummaryOptions.filter((option) => !isCustomOption(option.label))
  const shouldShowCollapsedQuickActions = compactQuickOptions.length > 0 && compactQuickOptions.length <= 2

  useEffect(() => {
    setAnswers(prompts.map(() => []))
    setCustomInputs(prompts.map(() => ''))
    setCollapsed(false)
    setLocalSubmitting(false)
    submittingRef.current = false
    setPendingFocusIndex(null)
  }, [prompts, request.id])

  useEffect(() => {
    if (!submitting) {
      submittingRef.current = false
      setLocalSubmitting(false)
    }
  }, [submitting])

  useEffect(() => {
    if (pendingFocusIndex === null) {
      return
    }

    const target = customInputRefs.current[pendingFocusIndex]
    if (!target) {
      return
    }

    const timer = window.requestAnimationFrame(() => {
      target.focus()
      const value = target.value || ''
      target.setSelectionRange(value.length, value.length)
      setPendingFocusIndex(null)
    })

    return () => {
      window.cancelAnimationFrame(timer)
    }
  }, [pendingFocusIndex])

  const canSubmit = useMemo(
    () =>
      prompts.every((prompt, index) => {
        const currentAnswers = answers[index] || []
        if ((prompt.options?.length || 0) === 0) {
          return customInputs[index]?.trim().length > 0
        }
        if (currentAnswers.length === 0) {
          return false
        }
        const customSelected = currentAnswers.some((answer) => isCustomOption(answer))
        if (customSelected) {
          return customInputs[index]?.trim().length > 0
        }
        return true
      }),
    [answers, customInputs, prompts]
  )

  const answeredCount = useMemo(
    () =>
      prompts.filter((prompt, index) => {
        const currentAnswers = answers[index] || []
        if ((prompt.options?.length || 0) === 0) {
          return customInputs[index]?.trim().length > 0
        }
        if (currentAnswers.length === 0) {
          return false
        }
        const customSelected = currentAnswers.some((answer) => isCustomOption(answer))
        return !customSelected || customInputs[index]?.trim().length > 0
      }).length,
    [answers, customInputs, prompts]
  )

  const handleSubmit = async (overrideAnswers?: string[][]) => {
    if (busy || submittingRef.current || (!overrideAnswers && !canSubmit)) {
      return
    }

    const normalized =
      overrideAnswers ||
      prompts.map((prompt, index) => {
        const currentAnswers = answers[index] || []
        if ((prompt.options?.length || 0) === 0) {
          return customInputs[index]?.trim() ? [customInputs[index].trim()] : []
        }
        if (!currentAnswers.some((answer) => isCustomOption(answer))) {
          return currentAnswers
        }
        return [customInputs[index].trim()]
      })
    submittingRef.current = true
    setLocalSubmitting(true)
    try {
      await onSubmit(normalized)
    } finally {
      submittingRef.current = false
      setLocalSubmitting(false)
    }
  }

  const handleRejectClick = async () => {
    if (busy || submittingRef.current) {
      return
    }

    submittingRef.current = true
    setLocalSubmitting(true)
    try {
      await onReject()
    } finally {
      submittingRef.current = false
      setLocalSubmitting(false)
    }
  }

  const handleOptionSelect = (questionIndex: number, option: OpenCodeQuestionOption, multiple?: boolean) => {
    if (busy) {
      return
    }

    setAnswers((current) => {
      const next = [...current]
      const existing = next[questionIndex] || []
      const selected = existing.includes(option.label)
      const nextAnswers = multiple
        ? selected
          ? existing.filter((item) => item !== option.label)
          : [...existing, option.label]
        : [option.label]
      next[questionIndex] = nextAnswers
      if (isCustomOption(option.label) && nextAnswers.includes(option.label)) {
        setPendingFocusIndex(questionIndex)
      }
      return next
    })
  }

  const handleExpandCustomInput = () => {
    if (!compactCustomOption || busy) {
      return
    }

    setCollapsed(false)
    setPendingFocusIndex(0)
    handleOptionSelect(0, compactCustomOption, prompts[0]?.multiple)
  }

  return (
    <DockContainer>
      <DockHeader>
        <DockTitleRow>
          <DockTitleGroup>
            <DockTitle>{t('opencode.questionDock.title')}</DockTitle>
            <DockBadge>
              {queueLength > 1
                ? t('opencode.questionDock.queueBadge', { position: queuePosition, total: queueLength })
                : t('opencode.questionDock.badge')}
            </DockBadge>
          </DockTitleGroup>
          <CollapseButton
            aria-label={collapsed ? t('opencode.questionDock.expand') : t('opencode.questionDock.collapse')}
            disabled={busy}
            onClick={() => setCollapsed((value) => !value)}
            type="button">
            {collapsed ? <CaretDown size={14} /> : <CaretUp size={14} />}
          </CollapseButton>
        </DockTitleRow>
        <DockMeta>
          {t('opencode.questionDock.answeredMeta', { answered: answeredCount, total: prompts.length })}
        </DockMeta>
      </DockHeader>

      {collapsed ? (
        <CollapsedSummary>
          <CollapsedText>{compactSummaryQuestion}</CollapsedText>
          <CollapsedActions>
            {shouldShowCollapsedQuickActions
              ? compactQuickOptions.map((option) => (
                  <CollapsedActionButton
                    disabled={busy}
                    key={option.label}
                    onClick={() => void handleSubmit([[option.label]])}
                    type="button">
                    {sanitizeOptionLabel(option.label)}
                  </CollapsedActionButton>
                ))
              : null}
            {compactCustomOption ? (
              <CollapsedCustomButton disabled={busy} onClick={handleExpandCustomInput} type="button">
                {sanitizeOptionLabel(compactCustomOption.label)}
              </CollapsedCustomButton>
            ) : null}
          </CollapsedActions>
        </CollapsedSummary>
      ) : (
        <>
          <ExpandedBody>
            {prompts.map((prompt, questionIndex) => {
              const currentAnswers = answers[questionIndex] || []
              const customSelected = currentAnswers.some((answer) => isCustomOption(answer))

              return (
                <QuestionBlock key={`${request.id}-${questionIndex}`}>
                  {prompt.header ? <QuestionHeader>{prompt.header}</QuestionHeader> : null}
                  <QuestionText>{prompt.question}</QuestionText>
                  <OptionList>
                    {(prompt.options || []).map((option, optionIndex) => {
                      const selected = currentAnswers.includes(option.label)
                      return (
                        <OptionCard
                          $selected={selected}
                          disabled={busy}
                          key={`${option.label}-${optionIndex}`}
                          onClick={() => handleOptionSelect(questionIndex, option, prompt.multiple)}
                          type="button">
                          <OptionTopRow>
                            <OptionLabel>{sanitizeOptionLabel(option.label)}</OptionLabel>
                            {isRecommendedOption(option.label) ? (
                              <RecommendedTag>{t('opencode.questionDock.recommended')}</RecommendedTag>
                            ) : null}
                          </OptionTopRow>
                          {option.description ? <OptionDescription>{option.description}</OptionDescription> : null}
                        </OptionCard>
                      )
                    })}
                  </OptionList>
                  {(customSelected || (prompt.options?.length || 0) === 0) && (
                    <CustomInputWrap>
                      <CustomInputLabel>{t('opencode.questionDock.customAnswerLabel')}</CustomInputLabel>
                      <CustomInput
                        disabled={busy}
                        onChange={(event) => {
                          const value = event.currentTarget.value
                          setCustomInputs((current) => {
                            const next = [...current]
                            next[questionIndex] = value
                            return next
                          })
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') {
                            event.preventDefault()
                            void handleRejectClick()
                          }
                          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && canSubmit) {
                            event.preventDefault()
                            void handleSubmit()
                          }
                        }}
                        placeholder={t('opencode.questionDock.customInputPlaceholder')}
                        ref={(element) => {
                          customInputRefs.current[questionIndex] = element
                        }}
                        rows={3}
                        value={customInputs[questionIndex] || ''}
                      />
                      <CustomInputHint>{t('opencode.questionDock.customInputHint')}</CustomInputHint>
                    </CustomInputWrap>
                  )}
                </QuestionBlock>
              )
            })}
          </ExpandedBody>

          <DockActions>
            <DockSecondaryButton disabled={busy} onClick={() => void handleRejectClick()} type="button">
              {t('opencode.questionDock.reject')}
            </DockSecondaryButton>
            <DockPrimaryButton disabled={busy || !canSubmit} onClick={() => void handleSubmit()} type="button">
              {t('opencode.questionDock.submit')}
            </DockPrimaryButton>
          </DockActions>
        </>
      )}
    </DockContainer>
  )
}

const DockContainer = styled.div`
  --question-dock-accent: #15803d;
  --question-dock-border: color-mix(in srgb, #22c55e 28%, var(--color-border) 72%);
  --question-dock-bg: linear-gradient(180deg, rgba(249, 253, 250, 0.98) 0%, rgba(243, 250, 246, 0.96) 100%);
  --question-dock-shadow: 0 10px 24px rgba(15, 23, 42, 0.06);
  --question-dock-chip-bg: rgba(255, 255, 255, 0.92); --question-dock-chip-border: var(--color-border);
  --question-dock-chip-text: var(--color-text); --question-dock-chip-selected-bg: rgba(34, 197, 94, 0.08);
  --question-dock-chip-selected-border: rgba(34, 197, 94, 0.45);
  --question-dock-subtle-bg: rgba(255, 255, 255, 0.82); --question-dock-input-bg: rgba(255, 255, 255, 0.98);
  --question-dock-badge-bg: rgba(34, 197, 94, 0.1); --question-dock-tag-bg: rgba(34, 197, 94, 0.12);

  display: flex; flex-direction: column; gap: 10px; width: 100%; min-width: 0; min-height: 0;
  max-height: min(42vh, 420px); flex-shrink: 0; padding: 12px 14px;
  border: 1px solid var(--question-dock-border); border-radius: 14px;
  background: var(--question-dock-bg); box-shadow: var(--question-dock-shadow); overflow: hidden;

  body[theme-mode='dark'] & {
    --question-dock-accent: #86efac;
    --question-dock-border: color-mix(in srgb, #22c55e 38%, var(--color-border) 62%);
    --question-dock-bg: linear-gradient(180deg, rgba(18, 40, 29, 0.96) 0%, rgba(14, 28, 22, 0.94) 100%);
    --question-dock-shadow: 0 14px 28px rgba(0, 0, 0, 0.32);
    --question-dock-chip-bg: rgba(22, 30, 27, 0.92);
    --question-dock-chip-border: color-mix(in srgb, #22c55e 18%, var(--color-border) 82%);
    --question-dock-chip-text: var(--color-text); --question-dock-chip-selected-bg: rgba(34, 197, 94, 0.18);
    --question-dock-chip-selected-border: rgba(74, 222, 128, 0.48);
    --question-dock-subtle-bg: rgba(255, 255, 255, 0.08); --question-dock-input-bg: rgba(8, 15, 12, 0.88);
    --question-dock-badge-bg: rgba(34, 197, 94, 0.18); --question-dock-tag-bg: rgba(34, 197, 94, 0.2);
  }
`

const DockHeader = styled.div`
  display: flex; flex-direction: column; gap: 6px; flex-shrink: 0;
`

const DockTitleRow = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
`

const DockTitleGroup = styled.div`
  display: flex; align-items: center; gap: 8px; min-width: 0;
`

const DockTitle = styled.div`
  color: var(--color-text); font-size: 14px; font-weight: 700;
`

const DockBadge = styled.div`
  padding: 4px 8px; border-radius: 999px; background: var(--question-dock-badge-bg);
  color: var(--question-dock-accent); font-size: 11px; font-weight: 700;
`

const CollapseButton = styled.button`
  display: inline-flex; align-items: center; justify-content: center; width: 24px;
  height: 24px; border: none; border-radius: 999px;
  background: var(--question-dock-subtle-bg); color: var(--color-text-2); cursor: pointer;
`

const DockMeta = styled.div`
  color: var(--color-text-3); font-size: 11px;
`

const CollapsedSummary = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 0;
`

const ExpandedBody = styled.div`
  display: flex; flex-direction: column; gap: 14px; min-height: 0; overflow-y: auto;
  overflow-x: hidden; padding-right: 4px; scrollbar-gutter: stable;
`

const CollapsedText = styled.div`
  flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; font-size: 12px; color: var(--color-text-2);
`

const CollapsedActions = styled.div`
  display: flex; gap: 6px; flex-shrink: 0;
`

const CollapsedActionButton = styled.button`
  padding: 6px 10px; border-radius: 10px; border: 1px solid var(--question-dock-chip-border);
  background: var(--question-dock-chip-bg); color: var(--question-dock-chip-text);
  font-size: 12px; cursor: pointer;
`

const CollapsedCustomButton = styled(CollapsedActionButton)`
  border-color: rgba(34, 197, 94, 0.4); color: var(--question-dock-accent);
`

const QuestionBlock = styled.div`
  display: flex; flex-direction: column; gap: 8px;
`

const QuestionHeader = styled.div`
  color: var(--question-dock-accent); font-size: 12px; font-weight: 700;
`

const QuestionText = styled.div`
  color: var(--color-text); font-size: 13px; line-height: 1.45;
`

const OptionList = styled.div`
  display: grid; gap: 8px;
`

const OptionCard = styled.button<{ $selected: boolean }>`
  display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border-radius: 12px;
  border: 1px solid
    ${({ $selected }) => ($selected ? 'var(--question-dock-chip-selected-border)' : 'var(--question-dock-chip-border)')};
  background: ${({ $selected }) => ($selected ? 'var(--question-dock-chip-selected-bg)' : 'var(--question-dock-chip-bg)')};
  text-align: left; cursor: pointer;
`

const OptionTopRow = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
`

const OptionLabel = styled.div`
  color: var(--color-text); font-size: 13px; font-weight: 600;
`

const RecommendedTag = styled.span`
  padding: 2px 6px; border-radius: 999px; background: var(--question-dock-tag-bg);
  color: var(--question-dock-accent); font-size: 10px; font-weight: 700;
`

const OptionDescription = styled.div`
  color: var(--color-text-3); font-size: 11px; line-height: 1.4;
`

const CustomInputWrap = styled.div`
  display: flex; flex-direction: column; gap: 6px;
`

const CustomInputLabel = styled.div`
  color: var(--color-text-2); font-size: 11px; font-weight: 600;
`

const CustomInput = styled.textarea`
  min-height: 72px; padding: 10px 12px; border-radius: 12px;
  border: 1px solid var(--question-dock-chip-border); background: var(--question-dock-input-bg);
  color: var(--color-text); font-size: 12px; line-height: 1.45; resize: vertical;

  &:focus {
    outline: none; border-color: rgba(34, 197, 94, 0.48); box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.12);
  }
`

const CustomInputHint = styled.div`
  color: var(--color-text-3); font-size: 10px;
`

const DockActions = styled.div`
  display: flex; justify-content: flex-end; gap: 8px; flex-shrink: 0;
`

const DockButtonBase = styled.button`
  min-width: 104px; padding: 8px 14px; border-radius: 12px;
  font-size: 12px; font-weight: 700; cursor: pointer;
`

const DockSecondaryButton = styled(DockButtonBase)`
  border: 1px solid var(--color-border); background: var(--color-background); color: var(--color-text-2);
`

const DockPrimaryButton = styled(DockButtonBase)`
  border: 1px solid rgba(34, 197, 94, 0.8);
  background: linear-gradient(180deg, #22c55e 0%, #16a34a 100%); color: #fff;
`
