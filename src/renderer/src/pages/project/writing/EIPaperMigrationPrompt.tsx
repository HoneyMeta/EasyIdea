import { loggerService } from '@logger'
import { FileArrowUp, FolderOpen, X } from '@phosphor-icons/react'
import type { WritingDocxMigrationResult } from '@shared/writingDocx'
import { App as AntdApp, Button, Space } from 'antd'
import type { FC } from 'react'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

const logger = loggerService.withContext('EIPaperMigrationPrompt')

type EIPaperMigrationPromptProps = {
  onClose: () => void
  onMigrated: (result: WritingDocxMigrationResult, options: { open: boolean }) => void | Promise<void>
  sourcePath: string
}

const EIPaperMigrationPrompt: FC<EIPaperMigrationPromptProps> = ({ onClose, onMigrated, sourcePath }) => {
  const { t } = useTranslation()
  const { message } = AntdApp.useApp()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const migrate = useCallback(
    async (open: boolean) => {
      setBusy(true)
      setError(null)
      try {
        const result = await window.api.writingDocx.migrateEIPaper({ sourcePath })
        await onMigrated(result, { open })
        if (result.notesPath) {
          message.warning(t('writing.eipaper.migrationNotes', '转换完成，但有部分内容写入了迁移报告'))
        } else {
          message.success(t('writing.eipaper.conversionSucceeded', '转换成功，原 EIPaper 已保留'))
        }
      } catch (migrationError) {
        logger.error('Failed to migrate EIPaper to DOCX', migrationError as Error, { sourcePath })
        const nextError = migrationError instanceof Error ? migrationError.message : String(migrationError)
        setError(nextError)
        message.error(t('writing.eipaper.conversionFailed', '转换失败'))
      } finally {
        setBusy(false)
      }
    },
    [message, onMigrated, sourcePath, t]
  )

  return (
    <PromptRoot>
      <PromptPanel>
        <PromptKicker>EIPaper</PromptKicker>
        <PromptTitle>{t('writing.eipaper.legacyTitle', 'EIPaper 即将下线')}</PromptTitle>
        <PromptDescription>
          {t(
            'writing.eipaper.legacyDescription',
            '建议尽快转换为 DOCX。转换会生成同名 Word 文档，并保留原 .eipaper 文件作为备份。'
          )}
        </PromptDescription>

        {error ? <ErrorBox>{error}</ErrorBox> : null}

        <PromptActions>
          <Button type="primary" icon={<FileArrowUp size={15} />} loading={busy} onClick={() => void migrate(true)}>
            {t('writing.eipaper.convertAndOpen', '自动转换为 DOCX 并打开')}
          </Button>
          <Button loading={busy} onClick={() => void migrate(false)}>
            {t('writing.eipaper.exportOnly', '仅导出 DOCX')}
          </Button>
          <Button icon={<FolderOpen size={15} />} onClick={() => void window.api.file.showInFolder(sourcePath)}>
            {t('coding.openInExplorer', '在文件管理器中显示')}
          </Button>
        </PromptActions>

        {error ? (
          <Space size={6}>
            <Button size="small" onClick={() => void migrate(true)}>
              {t('common.retry', '重试')}
            </Button>
            <Button size="small" type="text" icon={<X size={13} />} onClick={onClose}>
              {t('common.close', '关闭')}
            </Button>
          </Space>
        ) : (
          <CloseButton type="button" onClick={onClose}>
            {t('common.close', '关闭')}
          </CloseButton>
        )}
      </PromptPanel>
    </PromptRoot>
  )
}

const PromptRoot = styled.div`
  display: flex; align-items: center; justify-content: center; height: 100%; min-height: 0; padding: 28px;
  background: var(--color-background);
`

const PromptPanel = styled.div`
  width: min(560px, 100%); border: 1px solid var(--color-border); border-radius: 8px; padding: 22px;
  background: var(--color-background-soft);
`

const PromptKicker = styled.div`
  color: var(--color-primary); font-size: 11px; font-weight: 700; letter-spacing: 0;
  text-transform: uppercase;
`

const PromptTitle = styled.h2`
  margin: 8px 0 0;
  color: var(--color-text);
  font-size: 20px;
  line-height: 1.25;
`

const PromptDescription = styled.p`
  margin: 12px 0 0; color: var(--color-text-2); font-size: 13px; line-height: 1.7;
`

const PromptActions = styled.div`
  display: flex; flex-wrap: wrap; gap: 8px; margin: 18px 0 12px;
`

const ErrorBox = styled.div`
  margin-top: 14px; padding: 10px 12px; border: 1px solid var(--color-error); border-radius: 6px;
  color: var(--color-error); background: color-mix(in srgb, var(--color-error) 8%, transparent);
  font-size: 12px; line-height: 1.5; overflow-wrap: anywhere;
`

const CloseButton = styled.button`
  margin-top: 4px; padding: 0; border: 0; background: transparent; color: var(--color-text-3);
  cursor: pointer; font-size: 12px;

  &:hover { color: var(--color-text); }
`

export default EIPaperMigrationPrompt
