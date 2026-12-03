/**
 * "快速打开": a `.docx` opened from Explorer/Finder that is not inside any project. Edits the original
 * file in place (no copy, no move) with the in-house Word workbench: editing, saving, Word revisions
 * and comments. The AI assistant lives in a project's writing page, so AI actions are hidden here and
 * "加入项目" brings the document into a project (see addDocxToProject).
 */
import { FileDoc, FolderOpen, FolderSimplePlus } from '@phosphor-icons/react'
import PageLoading from '@renderer/components/PageLoading'
import { useRouteActivity } from '@renderer/context/RouteActivityContext'
import { openDocxInProjectWriting } from '@renderer/services/docxOpen/DocxOpenRequestService'
import { decodeQuickDocxPath, getFileBaseName, getQuickDocxTabId } from '@renderer/services/docxOpen/quickDocxRoute'
import { useAppDispatch } from '@renderer/store'
import { removeTab } from '@renderer/store/tabs'
import { App as AntdApp, Button, Empty, Tag, Tooltip } from 'antd'
import type { FC } from 'react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'
import styled from 'styled-components'

import AddDocxToProjectModal, { type AddedToProject } from './AddDocxToProjectModal'
import { setQuickDocxDirty } from './quickDocxDirtyRegistry'

const WordDocxWorkbench = lazy(() => import('@renderer/pages/project/writing/WordDocxWorkbench'))

const QuickDocxPage: FC = () => {
  const { encodedPath = '' } = useParams<{ encodedPath: string }>()
  const filePath = useMemo(() => decodeQuickDocxPath(encodedPath), [encodedPath])
  const { t } = useTranslation()
  const { message } = AntdApp.useApp()
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const isRouteActive = useRouteActivity()
  const [dirty, setDirty] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const dirtyHolderRef = useRef(Symbol('quick-docx-page'))

  useEffect(() => {
    if (!filePath) return
    const holder = dirtyHolderRef.current
    setQuickDocxDirty(filePath, holder, dirty)
    return () => setQuickDocxDirty(filePath, holder, false)
  }, [dirty, filePath])

  const handleShowInFolder = useCallback(() => {
    if (filePath) void window.api.file.showInFolder(filePath).catch(() => undefined)
  }, [filePath])

  const handleAdded = useCallback(
    (result: AddedToProject) => {
      setAddOpen(false)
      message.success(
        result.copied
          ? t('quickDocx.addToProject.copied', { project: result.project.name, path: result.projectFilePath })
          : t('quickDocx.addToProject.openedInPlace', { project: result.project.name })
      )
      const navigated = openDocxInProjectWriting(navigate, {
        projectId: result.project.id,
        itemId: result.itemId,
        filePath: result.projectFilePath
      })
      // from now on the project's file is the one being edited; close this view of the original
      if (navigated) setTimeout(() => dispatch(removeTab(getQuickDocxTabId(encodedPath))), 0)
    },
    [dispatch, encodedPath, message, navigate, t]
  )

  if (!filePath) {
    return (
      <Container>
        <Centered>
          <Empty description={t('quickDocx.invalidPath')} />
        </Centered>
      </Container>
    )
  }

  const fileName = getFileBaseName(filePath)

  return (
    <Container>
      <Header>
        <FileIcon>
          <FileDoc size={18} weight="duotone" />
        </FileIcon>
        <TitleBlock>
          <TitleRow>
            <FileName title={fileName}>{fileName}</FileName>
            <Tag bordered={false} color="blue">
              {t('quickDocx.badge')}
            </Tag>
          </TitleRow>
          <FilePathText title={filePath}>{filePath}</FilePathText>
        </TitleBlock>
        <HeaderSpacer />
        <AiHint>{t('quickDocx.aiHint')}</AiHint>
        <Tooltip title={t('writing.docx.large.showInFolder')}>
          <Button size="small" icon={<FolderOpen size={14} />} onClick={handleShowInFolder} />
        </Tooltip>
        <Button size="small" type="primary" icon={<FolderSimplePlus size={14} />} onClick={() => setAddOpen(true)}>
          {t('quickDocx.addToProject.button')}
        </Button>
      </Header>
      <Body>
        <EditorLayer>
          <Suspense fallback={<PageLoading />}>
            <WordDocxWorkbench active={isRouteActive} aiEnabled={false} filePath={filePath} onDirtyChange={setDirty} />
          </Suspense>
        </EditorLayer>
      </Body>
      <AddDocxToProjectModal
        open={addOpen}
        filePath={filePath}
        dirty={dirty}
        onCancel={() => setAddOpen(false)}
        onAdded={handleAdded}
      />
    </Container>
  )
}

const Container = styled.div`
  display: flex; flex-direction: column; flex: 1; width: 100%; height: 100%; min-width: 0; min-height: 0;
  overflow: hidden; background: var(--color-background);
`

const Centered = styled.div`
  display: flex; flex: 1; align-items: center; justify-content: center;
`

const Header = styled.div`
  display: flex; align-items: center; gap: 10px; flex-shrink: 0; min-width: 0; padding: 8px 14px;
  border-bottom: 0.5px solid var(--color-border);
`

const FileIcon = styled.div`
  display: flex; align-items: center; justify-content: center; flex-shrink: 0; width: 30px; height: 30px;
  border-radius: 8px; color: #2b579a; background: rgba(43, 87, 154, 0.1);
`

const TitleBlock = styled.div`
  display: flex; flex-direction: column; min-width: 0; gap: 2px;
`

const TitleRow = styled.div`
  display: flex; align-items: center; gap: 8px; min-width: 0;
`

const FileName = styled.div`
  overflow: hidden; font-size: 14px; font-weight: 600; color: var(--color-text-1); white-space: nowrap;
  text-overflow: ellipsis;
`

const FilePathText = styled.div`
  overflow: hidden; font-size: 12px; color: var(--color-text-3); white-space: nowrap; text-overflow: ellipsis;
`

const HeaderSpacer = styled.div`
  flex: 1; min-width: 8px;
`

const AiHint = styled.div`
  flex-shrink: 1; min-width: 0; overflow: hidden; font-size: 12px; color: var(--color-text-3);
  white-space: nowrap; text-overflow: ellipsis;
`

const Body = styled.div`
  position: relative; flex: 1; min-width: 0; min-height: 0; overflow: hidden;
`

const EditorLayer = styled.div`
  position: absolute; inset: 0; min-width: 0; min-height: 0; overflow: hidden;
`

export default QuickDocxPage
