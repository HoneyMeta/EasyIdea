import { Button } from 'antd'
import { useTranslation } from 'react-i18next'

export interface PersistedToolOutput {
  outputPath: string
  preview: string
}

interface Props {
  persistedOutput: PersistedToolOutput
}

export default function PersistedToolOutputNotice({ persistedOutput }: Props) {
  const { t } = useTranslation()

  const handleOpen = async () => {
    try {
      await window.api.file.openPath(persistedOutput.outputPath)
    } catch {
      window.toast?.error?.(
        t('files.error.open_path', {
          defaultValue: `Failed to open path ${persistedOutput.outputPath}`,
          path: persistedOutput.outputPath
        })
      )
    }
  }

  const handleShowInFolder = async () => {
    try {
      await window.api.file.showInFolder(persistedOutput.outputPath)
    } catch {
      window.toast?.error?.(
        t('files.error.open_path', {
          defaultValue: `Failed to open path ${persistedOutput.outputPath}`,
          path: persistedOutput.outputPath
        })
      )
    }
  }

  return (
    <div className="mb-3 flex flex-col gap-2 rounded-md border border-default-200 bg-background p-3">
      <div className="text-xs font-medium text-foreground">
        {t('message.tools.savedOutput.title', 'Large output was saved to a file')}
      </div>
      <code className="break-all rounded bg-default-100 px-2 py-1 text-[11px] text-foreground dark:bg-default-200/10">
        {persistedOutput.outputPath}
      </code>
      <div className="flex flex-wrap gap-2">
        <Button size="small" onClick={handleOpen}>
          {t('message.tools.savedOutput.open', 'Open saved output')}
        </Button>
        <Button size="small" onClick={handleShowInFolder}>
          {t('message.tools.savedOutput.reveal', 'Show in folder')}
        </Button>
      </div>
      <div className="text-xs font-medium text-foreground">
        {t('message.tools.savedOutput.preview', 'Saved preview')}
      </div>
      <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded bg-default-50 p-2 font-mono text-[11px] text-foreground dark:bg-default-100/10">
        {persistedOutput.preview}
      </pre>
    </div>
  )
}
