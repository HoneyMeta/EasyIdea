import { Archive, ArrowsOutSimple } from '@phosphor-icons/react'
import GitWorkbench from '@renderer/pages/project/git/GitWorkbench'
import { Button, Drawer, Tooltip } from 'antd'
import type { FC } from 'react'
import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import styled from 'styled-components'

const GIT_DRAWER_WIDTH_KEY = 'git-drawer-width'
const GIT_DRAWER_MIN_WIDTH = 520

function getDefaultDrawerWidth(): number {
  const saved = Number(localStorage.getItem(GIT_DRAWER_WIDTH_KEY))
  if (Number.isFinite(saved) && saved >= GIT_DRAWER_MIN_WIDTH) {
    return Math.min(saved, window.innerWidth - 120)
  }
  // 默认占屏幕约 2/3，版本树关系图需要空间
  return Math.min(Math.round(window.innerWidth * 0.66), 1200)
}

interface GitPanelDrawerProps {
  open: boolean
  onClose: () => void
  projectId?: string
  projectDataPath?: string | null
  projectName?: string
}

/**
 * 右侧抽屉承载的 Git 面板：复用 GitWorkbench（更改/历史/分支/远程/提交/推送），
 * 让用户在一秒写作/一秒编程等任意模块中随手查看历史、回滚、提交，而无需离开当前工作。
 */
const GitPanelDrawer: FC<GitPanelDrawerProps> = ({ open, onClose, projectId, projectDataPath, projectName }) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [drawerWidth, setDrawerWidth] = useState<number>(getDefaultDrawerWidth)
  const resizingRef = useRef(false)

  // 拖拽左缘调整抽屉宽度
  const handleResizeStart = useCallback((event: React.MouseEvent) => {
    event.preventDefault()
    resizingRef.current = true
    const handleMove = (moveEvent: MouseEvent) => {
      if (!resizingRef.current) return
      const nextWidth = Math.min(
        Math.max(window.innerWidth - moveEvent.clientX, GIT_DRAWER_MIN_WIDTH),
        window.innerWidth - 120
      )
      setDrawerWidth(nextWidth)
    }
    const handleUp = () => {
      resizingRef.current = false
      document.removeEventListener('mousemove', handleMove)
      document.removeEventListener('mouseup', handleUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      setDrawerWidth((width) => {
        localStorage.setItem(GIT_DRAWER_WIDTH_KEY, String(width))
        return width
      })
    }
    document.addEventListener('mousemove', handleMove)
    document.addEventListener('mouseup', handleUp)
    document.body.style.cursor = 'ew-resize'
    document.body.style.userSelect = 'none'
  }, [])

  return (
    <Drawer
      open={open}
      onClose={onClose}
      placement="right"
      width={drawerWidth}
      destroyOnHidden
      styles={{
        body: { padding: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative' }
      }}
      title={
        <DrawerTitle>
          <Archive size={18} weight="bold" />
          <span>{t('git.title', '存档')}</span>
          {projectName ? <ProjectTag title={projectName}>{projectName}</ProjectTag> : null}
        </DrawerTitle>
      }
      extra={
        projectId ? (
          <Tooltip title={t('git.fullscreen', '全屏打开存档模块（完整版本关系图体验）')}>
            <Button
              type="text"
              size="small"
              icon={<ArrowsOutSimple size={16} />}
              onClick={() => {
                onClose()
                navigate(`/project/${projectId}/git`)
              }}
            />
          </Tooltip>
        ) : undefined
      }>
      <ResizeHandle onMouseDown={handleResizeStart} />
      {projectDataPath ? (
        <WorkbenchHost>
          <GitWorkbench repoPath={projectDataPath} defaultTab="history" />
        </WorkbenchHost>
      ) : (
        <EmptyHint>{t('git.noProject', '请先打开一个项目')}</EmptyHint>
      )}
    </Drawer>
  )
}

const ResizeHandle = styled.div`
  position: absolute; left: 0; top: 0; bottom: 0; width: 5px; cursor: ew-resize; z-index: 10;

  &:hover { background: color-mix(in srgb, var(--color-primary) 30%, transparent); }
`

const DrawerTitle = styled.div`
  display: flex; align-items: center; gap: 8px; font-weight: 600;
`

const ProjectTag = styled.span`
  max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 12px; font-weight: 400; color: var(--color-text-3);
`

const WorkbenchHost = styled.div`
  flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden;
`

const EmptyHint = styled.div`
  flex: 1; display: flex; align-items: center; justify-content: center; color: var(--color-text-3);
`

export default GitPanelDrawer
