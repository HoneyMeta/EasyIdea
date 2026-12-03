import { Copy, File, FolderOpen, Paperclip } from '@phosphor-icons/react'
import ImageViewer from '@renderer/components/ImageViewer'
import { Dropdown, type MenuProps } from 'antd'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

type Props = {
  className?: string
  filePaths?: string[]
  images?: string[]
  variant?: 'compact' | 'generated'
}

function getDisplayName(filePath: string) {
  const normalized = String(filePath || '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
  return normalized.split('/').filter(Boolean).at(-1) || normalized
}

function toLocalFilePath(filePath: string) {
  const value = String(filePath || '').trim()
  if (!value.startsWith('file://')) {
    return value
  }

  try {
    const url = new URL(value)
    return decodeURIComponent(url.pathname).replace(/^\/([A-Za-z]:)/, '$1')
  } catch {
    return value.replace(/^file:\/\//, '').replace(/^\/([A-Za-z]:)/, '$1')
  }
}

async function copyText(text: string, t: TFunction) {
  await navigator.clipboard.writeText(text)
  window.toast.success(t('opencode.attachments.copied'))
}

async function copyFileToClipboard(filePath: string, t: TFunction) {
  const localPath = toLocalFilePath(filePath)
  const copied = await window.api.file.setClipboardEntries([localPath])
  if (!copied) {
    throw new Error('Failed to copy file entry')
  }
  window.toast.success(t('opencode.attachments.fileCopied'))
}

async function openFile(filePath: string) {
  await window.api.file.openPath(toLocalFilePath(filePath))
}

async function showFileInFolder(filePath: string) {
  await window.api.file.showInFolder(toLocalFilePath(filePath))
}

function getFileMenuItems(filePath: string, t: TFunction): MenuProps['items'] {
  return [
    {
      key: 'copy-file',
      label: t('opencode.attachments.copyFile'),
      icon: <Copy size={14} />,
      onClick: () => {
        copyFileToClipboard(filePath, t).catch(() => {
          window.toast.error(t('opencode.attachments.copyFileFailed'))
        })
      }
    },
    {
      key: 'copy-path',
      label: t('opencode.attachments.copyPath'),
      icon: <Copy size={14} />,
      onClick: () => {
        copyText(toLocalFilePath(filePath), t).catch(() => {
          window.toast.error(t('opencode.attachments.copyPathFailed'))
        })
      }
    },
    {
      key: 'show-in-folder',
      label: t('opencode.attachments.showInFolder'),
      icon: <FolderOpen size={14} />,
      onClick: () => {
        showFileInFolder(filePath).catch(() => {
          window.toast.error(t('opencode.attachments.openFolderFailed'))
        })
      }
    }
  ]
}

export default function OpenCodeUserAttachments({ className, filePaths, images, variant = 'compact' }: Props) {
  const { t } = useTranslation()
  const visibleImages = (images || []).map((image) => String(image || '').trim()).filter(Boolean)
  const visibleFiles = (filePaths || []).map((filePath) => String(filePath || '').trim()).filter(Boolean)

  if (visibleImages.length === 0 && visibleFiles.length === 0) {
    return null
  }

  return (
    <AttachmentStack className={className}>
      {visibleImages.length > 0 ? (
        <ImageGrid $variant={variant}>
          {visibleImages.map((src, index) => (
            <ImageSlot key={`${src.slice(0, 48)}-${index}`} $variant={variant}>
              <ImageViewer
                src={src}
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: variant === 'generated' ? 'contain' : 'cover',
                  borderRadius: 8,
                  border: '1px solid rgba(15, 23, 42, 0.12)',
                  background: 'rgba(255, 255, 255, 0.96)'
                }}
              />
            </ImageSlot>
          ))}
        </ImageGrid>
      ) : null}
      {visibleFiles.length > 0 ? (
        <FileList>
          {visibleFiles.map((filePath, index) => (
            <Dropdown
              key={`${filePath}-${index}`}
              menu={{ items: getFileMenuItems(filePath, t) }}
              trigger={['contextMenu']}>
              <FileChip
                type="button"
                title={toLocalFilePath(filePath)}
                onClick={(event) => {
                  event.stopPropagation()
                  openFile(filePath).catch(() => {
                    window.toast.error(t('opencode.attachments.openAttachmentFailed'))
                  })
                }}
                onContextMenu={(event) => event.stopPropagation()}>
                <Paperclip size={14} />
                <FileName>{getDisplayName(filePath)}</FileName>
                <File size={13} />
              </FileChip>
            </Dropdown>
          ))}
        </FileList>
      ) : null}
    </AttachmentStack>
  )
}

const AttachmentStack = styled.div`
  display: flex; width: 100%; min-width: 0; flex-direction: column; gap: 8px; margin-top: 8px;
`

const ImageGrid = styled.div<{ $variant: NonNullable<Props['variant']> }>`
  display: grid; width: 100%; min-width: 0;
  grid-template-columns: ${(props) =>
    props.$variant === 'generated'
      ? 'repeat(auto-fill, minmax(160px, 240px))'
      : 'repeat(auto-fill, minmax(96px, 140px))'};
  gap: 8px;

  @media (max-width: 480px) {
    grid-template-columns: ${(props) =>
      props.$variant === 'generated' ? 'minmax(0, 1fr)' : 'repeat(auto-fill, minmax(96px, 140px))'};
  }
`

const ImageSlot = styled.div<{ $variant: NonNullable<Props['variant']> }>`
  width: 100%; aspect-ratio: ${(props) => (props.$variant === 'generated' ? '1 / 1' : '4 / 3')};
  min-width: 0;

  .ant-image { width: 100%; height: 100%; display: block; }

  .ant-image-img { width: 100%; height: 100%; display: block; }
`

const FileList = styled.div`
  display: flex; flex-wrap: wrap; gap: 6px; min-width: 0;
`

const FileChip = styled.button`
  display: inline-flex; align-items: center; gap: 6px; max-width: 100%; min-width: 0; height: 30px;
  padding: 0 10px; border: 1px solid rgba(15, 23, 42, 0.12); border-radius: 8px;
  background: rgba(255, 255, 255, 0.78); color: var(--color-text); font-size: 12px; cursor: pointer;

  &:hover { background: rgba(255, 255, 255, 0.94); }
`

const FileName = styled.span`
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
`
