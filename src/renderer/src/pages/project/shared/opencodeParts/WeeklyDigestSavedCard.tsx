import { openReportWithSeed } from '@renderer/services/ReportSeedService'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import type { OpenCodeToolMessagePart } from '../../plan-mode/openCodeMessageParts'
import { getToolInput, toText } from './utils'

export interface WeeklyDigestSavedPayload {
  projectId: string
  projectName: string
  filePath: string
  relativePath: string
  markdown: string
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed = JSON.parse(text.slice(start, end + 1))
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** project_weekly_digest_save 成功后的结果；markdown 取自工具入参 */
export function parseWeeklyDigestSavedOutput(part: OpenCodeToolMessagePart): WeeklyDigestSavedPayload | null {
  if (part.status !== 'done') return null
  const record =
    part.output && typeof part.output === 'object' && !Array.isArray(part.output)
      ? (part.output as Record<string, unknown>)
      : parseJsonObject(toText(part.output))
  if (
    !record ||
    record.success !== true ||
    typeof record.filePath !== 'string' ||
    typeof record.projectId !== 'string'
  ) {
    return null
  }
  const markdown = getToolInput(part).markdown
  return {
    projectId: record.projectId,
    projectName: String(record.projectName || ''),
    filePath: record.filePath,
    relativePath: String(record.relativePath || record.filePath),
    markdown: typeof markdown === 'string' ? markdown : ''
  }
}

export function buildWeeklyDigestReportPrompt(relativePath: string): string {
  return `请以项目文件 ${relativePath} 中的本周进展为基础，做一份组会汇报幻灯片：只使用文件里的内容，不补充文件里没有的结果或数字。`
}

export default function WeeklyDigestSavedCard({ payload }: { payload: WeeklyDigestSavedPayload }) {
  const { t } = useTranslation()

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(payload.markdown)
      window.toast.success(t('common.copied'))
    } catch {
      window.toast.error(t('moduleChat.weeklyDigest.copyFailed'))
    }
  }

  const handleOpenFile = async () => {
    try {
      await window.api.file.openPath(payload.filePath)
    } catch {
      window.toast.error(t('moduleChat.weeklyDigest.openFailed'))
    }
  }

  const handleSendToReport = async () => {
    const opened = await openReportWithSeed(payload.projectId, buildWeeklyDigestReportPrompt(payload.relativePath))
    if (!opened) {
      window.toast.error(t('moduleChat.weeklyDigest.openReportFailed'))
    }
  }

  return (
    <Card>
      <Title>{t('moduleChat.weeklyDigest.saved', { path: payload.relativePath })}</Title>
      <Actions>
        {payload.markdown ? (
          <ActionButton type="button" onClick={() => void handleCopy()}>
            {t('moduleChat.weeklyDigest.copy')}
          </ActionButton>
        ) : null}
        <ActionButton type="button" onClick={() => void handleOpenFile()}>
          {t('moduleChat.weeklyDigest.openFile')}
        </ActionButton>
        <ActionButton type="button" onClick={() => void handleSendToReport()}>
          {t('moduleChat.weeklyDigest.sendToReport')}
        </ActionButton>
      </Actions>
    </Card>
  )
}

const Card = styled.div`
  display: flex; flex-direction: column; gap: 6px; margin: 6px 0; padding: 8px 12px;
  border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-background);
`

const Title = styled.div`
  font-size: 12px; color: var(--color-text-2); word-break: break-all;
`

const Actions = styled.div`
  display: flex; flex-wrap: wrap; gap: 12px;
`

const ActionButton = styled.button`
  border: none; background: transparent; padding: 0; color: var(--color-primary); font-size: 12px;
  cursor: pointer;

  &:hover { text-decoration: underline; }
`
