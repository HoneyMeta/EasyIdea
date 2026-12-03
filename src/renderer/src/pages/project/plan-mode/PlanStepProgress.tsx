/**
 * PlanStepProgress.tsx - 计划执行进度组件
 */
import { CheckCircle, Circle, SpinnerGap, XCircle } from '@phosphor-icons/react'
import type { FC, ReactElement } from 'react'
import styled from 'styled-components'

import type { PlanStep } from './planTypes'

interface Props {
  steps: PlanStep[]
  title?: string
}

const STATUS_ICON: Record<PlanStep['status'], ReactElement> = {
  pending: <Circle size={16} color="var(--color-text-4)" />,
  in_progress: <SpinnerGap size={16} color="var(--color-primary)" className="spin" />,
  completed: <CheckCircle size={16} color="var(--color-success, #52c41a)" />,
  failed: <XCircle size={16} color="var(--color-error, #ff4d4f)" />
}

const PlanStepProgress: FC<Props> = ({ steps, title }) => {
  return (
    <Container>
      {title && <PlanTitle>{title}</PlanTitle>}
      <StepList>
        {steps.map((step, idx) => (
          <StepItem key={step.id} $status={step.status}>
            <StepIcon>{STATUS_ICON[step.status]}</StepIcon>
            <StepContent>
              <StepHeader>
                <StepIndex>{idx + 1}.</StepIndex>
                <StepTitle>{step.title}</StepTitle>
              </StepHeader>
              <StepDesc>{step.description}</StepDesc>
              {step.result && <StepResult>{step.result}</StepResult>}
            </StepContent>
          </StepItem>
        ))}
      </StepList>
      <style>{`.spin { animation: spin 1s linear infinite; } @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
    </Container>
  )
}

const Container = styled.div`
  margin: 8px 0; padding: 12px; border-radius: 10px; background: var(--color-background);
  border: 1px solid var(--color-border);
`
const PlanTitle = styled.div`
  font-size: 14px; font-weight: 600; margin-bottom: 12px; color: var(--color-text);
`
const StepList = styled.div`
  display: flex; flex-direction: column; gap: 4px;
`
const StepItem = styled.div<{ $status: string }>`
  display: flex; gap: 10px; padding: 8px; border-radius: 6px;
  background: ${({ $status }) => ($status === 'in_progress' ? 'var(--color-primary-bg)' : 'transparent')};
`
const StepIcon = styled.div`
  flex-shrink: 0; padding-top: 2px;
`
const StepContent = styled.div`
  flex: 1; min-width: 0;
`
const StepHeader = styled.div`
  display: flex; align-items: center; gap: 4px;
`
const StepIndex = styled.span`
  font-size: 12px; font-weight: 600; color: var(--color-text-2);
`
const StepTitle = styled.span`
  font-size: 13px; font-weight: 500; color: var(--color-text);
`
const StepDesc = styled.div`
  font-size: 11px; color: var(--color-text-3); margin-top: 2px; line-height: 1.4;
`
const StepResult = styled.div`
  font-size: 11px; color: var(--color-text-2); margin-top: 4px; padding: 4px 8px;
  background: var(--color-background-soft); border-radius: 4px; border-left: 2px solid var(--color-primary);
`

export default PlanStepProgress
