import { Graph, ShieldCheck, Sparkle } from '@phosphor-icons/react'
import type { CodeGraphStatus } from '@shared/codeGraph'
import { Button, Modal, Space, Tag } from 'antd'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { getCodeGraphStatusText, getCodeGraphStatusTone } from './codeGraphViewHelpers'

interface CodeGraphAnalyzeDialogProps {
  open: boolean
  status?: CodeGraphStatus | null
  workspaceRoot?: string | null
  loading?: boolean
  mode?: CodeGraphAnalyzeDialogMode
  onCancel: () => void
  onConfirm: () => void
}

export type CodeGraphAnalyzeDialogMode = 'generate' | 'update' | 'update-with-ai' | 'regenerate'

const CodeGraphAnalyzeDialog: FC<CodeGraphAnalyzeDialogProps> = ({
  open,
  status,
  workspaceRoot,
  loading,
  mode = 'generate',
  onCancel,
  onConfirm
}) => {
  const { t } = useTranslation()
  const unsupported = status?.status === 'unsupported'
  const hasExistingMap = Boolean(status?.exists)
  const effectiveMode = hasExistingMap ? mode : 'generate'
  const title =
    effectiveMode === 'regenerate'
      ? t('coding.codeMap.dialog.titleRegenerate')
      : effectiveMode === 'update-with-ai'
        ? t('coding.codeMap.dialog.titleUpdateWithAi')
        : hasExistingMap
          ? t('coding.codeMap.dialog.titleUpdate')
          : t('coding.codeMap.dialog.titleGenerate')
  const confirmText =
    effectiveMode === 'regenerate'
      ? t('coding.codeMap.dialog.confirmRegenerate')
      : effectiveMode === 'update-with-ai'
        ? t('coding.codeMap.dialog.confirmUpdateWithAi')
        : hasExistingMap
          ? t('coding.codeMap.dialog.confirmUpdateOnly')
          : t('coding.codeMap.dialog.titleGenerate')

  return (
    <Modal
      title={
        <TitleRow>
          <Graph size={17} />
          <span>{title}</span>
          <Tag color={getCodeGraphStatusTone(status)}>{getCodeGraphStatusText(t, status)}</Tag>
        </TitleRow>
      }
      open={open}
      width={560}
      onCancel={onCancel}
      footer={
        <Space>
          <Button onClick={onCancel} disabled={loading}>
            {t('common.cancel')}
          </Button>
          <Button type="primary" onClick={onConfirm} loading={loading} disabled={unsupported}>
            {confirmText}
          </Button>
        </Space>
      }
      destroyOnHidden>
      <DialogBody>
        {unsupported ? (
          <NoticeBox>{t('coding.codeMap.dialog.unsupportedNotice')}</NoticeBox>
        ) : (
          <>
            <WorkspaceBox>
              <span>{t('coding.codeMap.dialog.scanScope')}</span>
              <code title={workspaceRoot || ''}>{workspaceRoot || t('coding.codeMap.dialog.noWorkspace')}</code>
            </WorkspaceBox>

            <ShortCopy>
              {effectiveMode === 'regenerate'
                ? t('coding.codeMap.dialog.copyRegenerate')
                : effectiveMode === 'update-with-ai'
                  ? t('coding.codeMap.dialog.copyUpdateWithAi')
                  : hasExistingMap
                    ? t('coding.codeMap.dialog.copyUpdate')
                    : t('coding.codeMap.dialog.copyGenerate')}
            </ShortCopy>

            {hasExistingMap && effectiveMode !== 'regenerate' && (
              <PreserveBox>
                <Sparkle size={15} weight="fill" />
                <span>{t('coding.codeMap.dialog.preserveHint')}</span>
              </PreserveBox>
            )}

            {effectiveMode === 'regenerate' && (
              <DangerBox>
                <Sparkle size={15} weight="fill" />
                <span>{t('coding.codeMap.dialog.dangerHint')}</span>
              </DangerBox>
            )}

            <SafetyBox>
              <ShieldCheck size={15} />
              <span>{t('coding.codeMap.dialog.safetyHint')}</span>
            </SafetyBox>
          </>
        )}
      </DialogBody>
    </Modal>
  )
}

export default CodeGraphAnalyzeDialog

const TitleRow = styled.span`
  display: inline-flex; align-items: center; gap: 8px;
`

const DialogBody = styled.div`
  display: flex; flex-direction: column; gap: 12px; color: var(--color-text-2);
`

const ShortCopy = styled.p`
  margin: 0; color: var(--color-text-2); font-size: 13px; line-height: 1.7;
`

const WorkspaceBox = styled.div`
  display: flex; flex-direction: column; gap: 6px; padding: 10px; border: 1px solid var(--color-border);
  border-radius: 8px; background: var(--color-background-soft);

  span { color: var(--color-text-3); font-size: 12px; }

  code { color: var(--color-text); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`

const SafetyBox = styled.div`
  display: flex; align-items: flex-start; gap: 7px; padding: 10px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 28%, var(--color-border)); border-radius: 8px;
  background: color-mix(in srgb, var(--color-primary-bg) 36%, var(--color-background));
  color: var(--color-text-2); font-size: 12px; line-height: 1.55;
`

const PreserveBox = styled(SafetyBox)`
  border-color: color-mix(in srgb, var(--color-success, #16a34a) 36%, var(--color-border));
  background: color-mix(in srgb, var(--color-success, #16a34a) 10%, var(--color-background));
  color: var(--color-text);
`

const DangerBox = styled(SafetyBox)`
  border-color: color-mix(in srgb, var(--color-error, #dc2626) 38%, var(--color-border));
  background: color-mix(in srgb, var(--color-error, #dc2626) 10%, var(--color-background));
  color: var(--color-text);
`

const NoticeBox = styled.div`
  padding: 12px; border: 1px solid color-mix(in srgb, var(--color-warning) 36%, var(--color-border));
  border-radius: 8px; background: var(--color-background-soft); color: var(--color-text-2); font-size: 13px;
  line-height: 1.6;
`
