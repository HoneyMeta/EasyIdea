/**
 * The paper-clip button of a chat input: picks files with the system dialog and adds them to the
 * attachments. With more than 20 accepted extensions the dialog lists every file (a long filter makes
 * the dialog slow) and unsupported picks are dropped afterwards, with a note saying how many.
 */
import { Paperclip } from '@phosphor-icons/react'
import { ActionIconButton } from '@renderer/components/Buttons'
import type { FileMetadata } from '@renderer/types'
import { filterSupportedFiles } from '@renderer/utils/file'
import { Tooltip } from 'antd'
import type { Dispatch, SetStateAction } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

/** Above this many extensions the dialog shows all files. */
const FILTER_LIMIT = 20

const SEVERAL_FILES = ['openFile', 'multiSelections'] as const

type Attached = { files: FileMetadata[]; setFiles: Dispatch<SetStateAction<FileMetadata[]>> }

/** `extensions` are the accepted ones, with the dot. */
type Props = Attached & { couldAddImageFile: boolean; extensions: string[]; disabled?: boolean }

export default function AttachmentButton({ couldAddImageFile, extensions, files, setFiles, disabled }: Props) {
  const { t } = useTranslation()
  const [choosing, setChoosing] = useState(false)
  const label = t(couldAddImageFile ? 'chat.input.upload.image_or_document' : 'chat.input.upload.document')

  const choose = async () => {
    if (choosing) return
    const anyFile = extensions.length > FILTER_LIMIT
    setChoosing(true)
    const picked = await window.api.file.select({
      properties: [...SEVERAL_FILES],
      filters: [
        { name: 'Files', extensions: anyFile ? ['*'] : extensions.map((extension) => extension.replace('.', '')) }
      ]
    })
    setChoosing(false)
    if (!picked) return
    if (!anyFile) {
      setFiles([...files, ...picked])
      return
    }
    const supported = await filterSupportedFiles(picked, extensions)
    if (supported.length > 0) setFiles([...files, ...supported])
    const dropped = picked.length - supported.length
    if (dropped !== 0) window.toast.info(t('chat.input.file_not_supported_count', { count: dropped }))
  }

  return (
    <Tooltip placement="top" title={label} mouseLeaveDelay={0} arrow>
      <ActionIconButton onClick={choose} active={files.length > 0} disabled={disabled} aria-label={label}>
        <Paperclip size={18} />
      </ActionIconButton>
    </Tooltip>
  )
}
