import { X } from '@phosphor-icons/react'
import type { TabsProps } from 'antd'
import { App, Dropdown, Tabs, Tooltip } from 'antd'
import type { FC, ReactNode } from 'react'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { closeOthers, closeToRight, closeUnmodified } from './tabUtils'

interface OpenFileLike {
  id: string
  path: string
  name: string
  modified: boolean
  pinned?: boolean
  preview?: boolean
}

interface ProjectEditorTabsProps {
  openFiles: OpenFileLike[]
  activeKey?: string
  onChange: (fileId: string) => void
  onCloseFile: (fileId: string) => void
  onCloseFiles?: (fileIds: string[]) => void | Promise<void>
  onLocateInTree: (filePath: string) => void
  onPinFile?: (fileId: string) => void
  onReorderFiles?: (sourceId: string, targetId: string) => void
  renderFileIcon: (fileName: string, isFolder: boolean, expanded?: boolean) => ReactNode
  extraActions?: ReactNode
  extraItems?: TabsProps['items']
  placeholderItems?: TabsProps['items']
}

const ProjectEditorTabs: FC<ProjectEditorTabsProps> = ({
  openFiles,
  activeKey,
  onChange,
  onCloseFile,
  onCloseFiles,
  onLocateInTree,
  onPinFile,
  onReorderFiles,
  renderFileIcon,
  extraActions,
  extraItems,
  placeholderItems
}) => {
  const { t } = useTranslation()
  const { message: messageApi } = App.useApp()
  const [draggedFileId, setDraggedFileId] = useState<string | null>(null)

  const runCloseAction = useCallback(
    async (fileIds: string[]) => {
      if (fileIds.length === 0) {
        return
      }
      if (onCloseFiles) {
        await onCloseFiles(fileIds)
        return
      }
      fileIds.forEach((fileId) => onCloseFile(fileId))
    },
    [onCloseFile, onCloseFiles]
  )

  const tabItems = useMemo<NonNullable<TabsProps['items']>>(() => {
    return openFiles.map((file) => {
      const menuItems = [
        {
          key: 'close',
          label: t('common.close', '关闭'),
          onClick: () => onCloseFile(file.id)
        },
        {
          key: 'closeOthers',
          label: t('coding.closeOtherTabs', '关闭其他'),
          disabled: closeOthers(openFiles, file.id).length === 0,
          onClick: () => void runCloseAction(closeOthers(openFiles, file.id))
        },
        {
          key: 'closeToRight',
          label: t('coding.closeTabsToRight', '关闭右侧'),
          disabled: closeToRight(openFiles, file.id).length === 0,
          onClick: () => void runCloseAction(closeToRight(openFiles, file.id))
        },
        {
          key: 'closeUnmodified',
          label: t('coding.closeUnmodifiedTabs', '关闭未修改'),
          disabled: closeUnmodified(openFiles).length === 0,
          onClick: () => void runCloseAction(closeUnmodified(openFiles))
        },
        { type: 'divider' as const },
        {
          key: 'locate',
          label: t('coding.revealInExplorer', '在文件树中定位'),
          onClick: () => onLocateInTree(file.path)
        },
        {
          key: 'copyPath',
          label: t('coding.copyPath', '复制路径'),
          onClick: async () => {
            await navigator.clipboard.writeText(file.path)
            messageApi.success(t('common.copied', '已复制'))
          }
        }
      ]

      if (file.preview || !file.pinned) {
        menuItems.splice(1, 0, {
          key: 'pin',
          label: t('coding.pinTab', '固定标签'),
          onClick: () => onPinFile?.(file.id)
        })
      }

      return {
        key: file.id,
        label: (
          <Dropdown menu={{ items: menuItems }} trigger={['contextMenu']}>
            <TabLabel
              $preview={Boolean(file.preview && !file.pinned)}
              draggable={Boolean(onReorderFiles)}
              title={file.path}
              onDoubleClick={() => onPinFile?.(file.id)}
              onDragStart={(event) => {
                if (!onReorderFiles) return
                setDraggedFileId(file.id)
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', file.id)
              }}
              onDragOver={(event) => {
                if (!onReorderFiles || !draggedFileId || draggedFileId === file.id) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
              }}
              onDrop={(event) => {
                event.preventDefault()
                const sourceId = draggedFileId || event.dataTransfer.getData('text/plain')
                setDraggedFileId(null)
                if (sourceId && sourceId !== file.id) {
                  onReorderFiles?.(sourceId, file.id)
                }
              }}
              onDragEnd={() => setDraggedFileId(null)}>
              {renderFileIcon(file.name, false)}
              <span>{file.name}</span>
              {file.modified ? <ModifiedDot /> : null}
              <CloseButton
                onClick={(event) => {
                  event.stopPropagation()
                  onCloseFile(file.id)
                }}>
                <Tooltip title={t('common.close', '关闭')}>
                  <X size={12} />
                </Tooltip>
              </CloseButton>
            </TabLabel>
          </Dropdown>
        )
      }
    })
  }, [
    draggedFileId,
    messageApi,
    onCloseFile,
    onLocateInTree,
    onPinFile,
    onReorderFiles,
    openFiles,
    renderFileIcon,
    runCloseAction,
    t
  ])

  const items: TabsProps['items'] =
    tabItems.length > 0 || (extraItems?.length ?? 0) > 0
      ? [...tabItems, ...(extraItems ?? [])]
      : (placeholderItems ?? [])

  return (
    <Tabs
      type="card"
      size="small"
      activeKey={activeKey}
      onChange={onChange}
      items={items}
      tabBarExtraContent={extraActions}
    />
  )
}

export default ProjectEditorTabs

const TabLabel = styled.div<{ $preview?: boolean }>`
  display: inline-flex; align-items: center; gap: 6px; max-width: 240px;

  > span {
    min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    font-style: ${({ $preview }) => ($preview ? 'italic' : 'normal')};
  }
`

const ModifiedDot = styled.span`
  width: 6px; height: 6px; border-radius: 999px; background: var(--color-primary); flex-shrink: 0;
`

const CloseButton = styled.button`
  display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border: none;
  border-radius: 4px; background: transparent; color: var(--color-text-3); cursor: pointer; flex-shrink: 0;

  &:hover { background: var(--color-background-soft); color: var(--color-text-1); }
`
