import { loggerService } from '@logger'
import TextFilePreviewPopup from '@renderer/components/Popups/TextFilePreview'
import { FILE_TYPE, type FileType } from '@renderer/types'
import { useTranslation } from 'react-i18next'

const log = loggerService.withContext('FileAction')

/** Opens a text attachment in the built-in viewer (highlighted by its extension). */
async function showText(path: string, title: string, extension?: string) {
  const text = await window.api.fs.readText(path)
  TextFilePreviewPopup.show(text, title, extension?.replace(/^\./, ''))
}

/** `preview(...)` opens an attachment: text files in the built-in viewer, anything else with the system's app. */
export function useAttachment() {
  const { t } = useTranslation()

  async function preview(path: string, title: string, fileType: FileType, extension?: string) {
    try {
      if (fileType === FILE_TYPE.TEXT) await showText(path, title, extension)
      else window.api.file.openPath(path)
    } catch (error) {
      log.error(`Error opening ${path}:`, error as Error)
      window.modal.error({ centered: true, content: t('files.preview.error') })
    }
  }

  return { preview }
}
