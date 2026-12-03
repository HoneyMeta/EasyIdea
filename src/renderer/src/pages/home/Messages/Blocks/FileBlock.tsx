/**
 * A file attached to a message, as a read-only antd upload list entry. Clicking the name previews the
 * file (text files in the text viewer, others in the system app); a file type the app cannot tell
 * gets an error dialog instead.
 */
import { useAttachment } from '@renderer/hooks/useAttachment'
import FileManager from '@renderer/services/FileManager'
import type { FileMessageBlock } from '@renderer/types/newMessage'
import { parseFileTypes } from '@renderer/utils'
import type { UploadFile } from 'antd'
import { Upload } from 'antd'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

const FILE_URL = 'file://'
const ROW_SPACING = { marginTop: 2, marginBottom: 8 }

function FileBlock({ block }: { block: FileMessageBlock }) {
  const { t } = useTranslation()
  const { preview } = useAttachment()
  const file = block.file
  if (!file) return null

  // `preview` carries the extension through antd's list item
  const entry: UploadFile = {
    uid: file.id,
    url: FILE_URL + FileManager.getSafePath(file),
    status: 'done',
    name: FileManager.formatFileName(file),
    type: file.type,
    preview: file.ext
  }

  const open = (item: UploadFile) => {
    if (item.url === undefined || item.type === undefined) return
    const kind = parseFileTypes(item.type)
    if (kind === null) {
      window.modal.error({ content: t('files.preview.error'), centered: true })
      return
    }
    const path = item.url.startsWith(FILE_URL) ? item.url.replace(FILE_URL, '') : item.url
    preview(path, item.name, kind, item.preview)
  }

  return (
    <AttachmentRow style={ROW_SPACING} className="message-attachments">
      <ReadOnlyList listType="text" disabled fileList={[entry]} onPreview={open} />
    </AttachmentRow>
  )
}

const AttachmentRow = styled.div`
  display: flex; flex-direction: row; gap: 10px; margin-top: 8px;
`

const ReadOnlyList = styled(Upload)`
  .ant-upload-list-item-name {
    display: inline-block; max-width: 220px; vertical-align: bottom;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
`

export default memo(FileBlock)
