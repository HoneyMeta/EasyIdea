/**
 * The files attached to a message being written, as closable tags with an icon for the file type (a small
 * picture for images) and a shortened name. Hovering a name shows its full name, size and (for images) a thumbnail; clicking it
 * opens the image or previews the file. Right-clicking a text file asks whether to paste it into the
 * message as text, which the caller then does.
 */
import {
  File,
  FileDoc,
  FileImage,
  FilePdf,
  FilePpt,
  FileText,
  FileXls,
  FileZip,
  FolderOpen,
  Globe,
  Link
} from '@phosphor-icons/react'
import ConfirmDialog from '@renderer/components/ConfirmDialog'
import CustomTag from '@renderer/components/Tags/CustomTag'
import { useAttachment } from '@renderer/hooks/useAttachment'
import FileManager from '@renderer/services/FileManager'
import type { FileMetadata } from '@renderer/types'
import { formatFileSize } from '@renderer/utils'
import { Flex, Image, Tooltip } from 'antd'
import type { CSSProperties, MouseEvent, ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

const NAME_LIMIT = 20
const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp']

const shortened = (name: string) => (name.length > NAME_LIMIT ? `${name.slice(0, NAME_LIMIT - 3)}...` : name)

const filled = (Icon: typeof File) => () => <Icon weight="fill" />

/** Icon per extension group; extensions not listed get the plain file icon. */
const ICON_GROUPS: Array<[string[], () => ReactNode]> = [
  [['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp'], filled(FileImage)],
  [['.doc', '.docx'], filled(FileDoc)],
  [['.xls', '.xlsx'], filled(FileXls)],
  [['.ppt', '.pptx'], filled(FilePpt)],
  [['.pdf'], filled(FilePdf)],
  [['.md', '.markdown'], filled(FileText)],
  [['.zip', '.rar', '.7z', '.tar', '.gz'], filled(FileZip)],
  [['.txt', '.json', '.log', '.yml', '.yaml', '.xml', '.csv', '.tscn', '.gd'], filled(FileText)],
  [['.url'], () => <Link />],
  [['.sitemap'], () => <Globe />],
  [['.folder'], filled(FolderOpen)]
]

function fileIcon(extension?: string): ReactNode {
  const lower = extension?.toLowerCase() ?? ''
  const group = ICON_GROUPS.find(([extensions]) => extensions.includes(lower))
  return group ? group[1]() : <File weight="fill" />
}

const isImage = (file: FileMetadata) => IMAGE_EXTENSIONS.includes(file.ext.toLocaleLowerCase())
const imageAddress = (file: FileMetadata) => 'file://' + FileManager.getSafePath(file)

/** The tag icon of an image: the picture itself, or the image icon when it cannot be shown. */
function ImageIcon({ file }: { file: FileMetadata }) {
  const [failed, setFailed] = useState(false)
  if (failed) return fileIcon(file.ext)
  return <Thumb src={imageAddress(file)} alt="" draggable={false} onError={() => setFailed(true)} />
}

const THUMBNAIL = { width: 80, maxHeight: 200 }
const BREAK_ANYWHERE = { wordBreak: 'break-all' } as const
const TOOLTIP_BODY = { body: { padding: 5 } }
const DETAILS_LAYOUT = { vertical: true, gap: 2, align: 'center' } as const

function AttachmentName({ file }: { file: FileMetadata }) {
  const attachment = useAttachment()
  const [viewing, setViewing] = useState(false)
  const image = isImage(file)
  const fullName = FileManager.formatFileName(file)
  const size = formatFileSize(file.size)
  const address = imageAddress(file)

  const open = () => {
    if (image) setViewing(true)
    else attachment.preview(FileManager.getSafePath(file), fullName, file.type, file.ext)
  }

  const details = (
    <Flex {...DETAILS_LAYOUT}>
      {image && (
        <Image
          style={THUMBNAIL}
          src={address}
          preview={{ visible: viewing, src: address, onVisibleChange: setViewing }}
        />
      )}
      <span style={BREAK_ANYWHERE}>{fullName}</span>
      {size}
    </Flex>
  )

  return (
    <Tooltip styles={TOOLTIP_BODY} fresh title={details}>
      <Name onClick={open} title={fullName}>
        {shortened(fullName)}
      </Name>
    </Tooltip>
  )
}

type PasteRequest = (file: FileMetadata, event: MouseEvent<HTMLDivElement>) => void
type TagLook = { className?: string; color?: string; tagSize?: number; tagStyle?: CSSProperties }

/** `onAttachmentContextMenu` runs after the user agreed to paste a text file into the message. */
type Props = TagLook & {
  files: FileMetadata[]
  setFiles(next: FileMetadata[]): void
  onAttachmentContextMenu?: PasteRequest
}

/** The event handed to the paste callback: the real one is long gone by the time the user confirms. */
const SETTLED_EVENT = { preventDefault() {}, stopPropagation() {} }

export default function AttachmentPreview({
  files,
  setFiles,
  onAttachmentContextMenu,
  className,
  color = '#37a5aa',
  tagSize = 12,
  tagStyle
}: Props) {
  const { t } = useTranslation()
  const [question, setQuestion] = useState<{ file: FileMetadata; x: number; y: number } | null>(null)

  /** Asks above the tag whether to paste the file as text, for text files only. */
  const askToPaste = async (file: FileMetadata, event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    const tag = event.currentTarget.getBoundingClientRect()
    const anchor = { x: tag.left + tag.width / 2, y: tag.top }
    try {
      setQuestion((await window.api.file.isTextFile(file.path)) ? { file, ...anchor } : null)
    } catch {
      setQuestion(null)
    }
  }

  const paste = () => {
    if (question && onAttachmentContextMenu)
      onAttachmentContextMenu(question.file, SETTLED_EVENT as MouseEvent<HTMLDivElement>)
    setQuestion(null)
  }

  if (!files?.length) return null

  return (
    <>
      <Tags className={className}>
        {files.map((attached) => (
          <CustomTag
            key={attached.id}
            icon={isImage(attached) ? <ImageIcon file={attached} /> : fileIcon(attached.ext)}
            color={color}
            size={tagSize}
            style={tagStyle}
            closable
            onClose={() => setFiles(files.filter((other) => other.id !== attached.id))}
            onContextMenu={(event) => void askToPaste(attached, event)}>
            <AttachmentName file={attached} />
          </CustomTag>
        ))}
      </Tags>
      {question && (
        <ConfirmDialog
          x={question.x}
          y={question.y}
          message={t('chat.input.paste_text_file_confirm')}
          onConfirm={paste}
          onCancel={() => setQuestion(null)}
        />
      )}
    </>
  )
}

const Tags = styled.div`
  display: flex; flex-wrap: wrap; gap: 4px 4px; width: 100%; padding: 5px 15px 5px 15px;
`

/** A little taller than the tag's text; wide pictures are letterboxed. */
const Thumb = styled.img`
  display: block; height: 1.6em; min-width: 1.2em; max-width: 2.8em; object-fit: contain; border-radius: 3px;
  background: var(--color-background); box-shadow: 0 0 0 1px var(--color-border);
`

const Name = styled.span`
  cursor: pointer;
  &:hover { text-decoration: underline; }
`
