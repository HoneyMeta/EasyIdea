import OpenCodeTimelineMessageItem from '@renderer/components/OpenCodeSession/OpenCodeTimelineMessageItem'
import OpenCodeUserAttachments from '@renderer/components/OpenCodeSession/OpenCodeUserAttachments'
import { useSettings } from '@renderer/hooks/useSettings'
import OpenCodeReviewBlock from '@renderer/pages/home/Messages/OpenCodeReviewBlock'
import { canOpenLocalCodingFile } from '@renderer/pages/project/coding/codingFileOpenSupport'
import type { OpenCodeMessagePart } from '@renderer/pages/project/plan-mode/openCodeMessageParts'
import OpenCodeMessageParts from '@renderer/pages/project/shared/OpenCodeMessageParts'
import CodingWorkspaceGateway from '@renderer/services/CodingWorkspaceGateway'
import type { OpenCodeProjectedMessage } from '@renderer/services/OpenCodeMessageProjectionService'
import { isTextFile } from '@renderer/utils/file'
import type { OpenCodeReviewDiff } from '@renderer/utils/opencodeMessageParts'
import { extractOpenCodeReviewFromParts } from '@renderer/utils/opencodeToolMetadata'
import type { ReactNode } from 'react'
import { memo, useCallback, useMemo } from 'react'
import styled from 'styled-components'

import ResearchClawAssistantPlaceholder, {
  RESEARCH_CLAW_ASSISTANT_PENDING_TEXT
} from './ResearchClawAssistantPlaceholder'

type Props = {
  actionSlot?: ReactNode
  aggregateOpenCodeParts?: OpenCodeMessagePart[]
  index?: number
  message: OpenCodeProjectedMessage
  previousUserMessage?: OpenCodeProjectedMessage | null
  projectDataPath?: string | null
  projectId?: string | null
  route: string
  showTimestamp?: boolean
  total: number
}

function isAbsoluteLocalPath(filePath: string) {
  return /^(?:[a-zA-Z]:[\\/]|\\\\|\/)/.test(filePath)
}

function getDirectoryPath(filePath: string) {
  return filePath.replace(/[\\/][^\\/]*$/, '') || filePath
}

function getPathRootSegmentCount(segments: string[]) {
  if (segments[0] === '' && segments[1] === '') {
    return 4
  }
  if (segments[0] === '' || /^[A-Za-z]:$/.test(segments[0])) {
    return 1
  }
  return 0
}

function normalizeComparableLocalPath(filePath: string) {
  const segments = String(filePath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .split('/')
  const minSegmentCount = getPathRootSegmentCount(segments)
  const normalizedSegments = segments.slice(0, minSegmentCount)

  for (const segment of segments.slice(minSegmentCount)) {
    if (!segment || segment === '.') {
      continue
    }
    if (segment === '..') {
      if (normalizedSegments.length > minSegmentCount) {
        normalizedSegments.pop()
      }
      continue
    }
    normalizedSegments.push(segment)
  }

  return normalizedSegments.join('/').toLowerCase()
}

function isSameOrNestedLocalPath(filePath: string, basePath?: string | null) {
  const normalizedBasePath = normalizeComparableLocalPath(basePath || '')
  const normalizedFilePath = normalizeComparableLocalPath(filePath)
  return Boolean(
    normalizedBasePath &&
      normalizedFilePath &&
      (normalizedFilePath === normalizedBasePath || normalizedFilePath.startsWith(`${normalizedBasePath}/`))
  )
}

function resolveLocalProjectPath(filePath: string, projectDataPath?: string | null) {
  const normalizedFilePath = String(filePath || '').trim()
  const normalizedProjectDataPath = String(projectDataPath || '').trim()
  if (!normalizedFilePath || !normalizedProjectDataPath || isAbsoluteLocalPath(normalizedFilePath)) {
    return normalizedFilePath
  }

  const separator = normalizedProjectDataPath.includes('\\') ? '\\' : '/'
  const baseSegments = normalizedProjectDataPath.replace(/\\/g, '/').replace(/\/+$/, '').split('/')
  const minSegmentCount = getPathRootSegmentCount(baseSegments)

  for (const segment of normalizedFilePath.replace(/\\/g, '/').split('/')) {
    if (!segment || segment === '.') {
      continue
    }
    if (segment === '..') {
      if (baseSegments.length > minSegmentCount) {
        baseSegments.pop()
      }
      continue
    }
    baseSegments.push(segment)
  }

  const resolvedPath = baseSegments.join('/')
  return separator === '\\' ? resolvedPath.replace(/\//g, '\\') : resolvedPath
}

const OpenCodeProjectedMessageItem = ({
  actionSlot,
  aggregateOpenCodeParts: rawAggregateOpenCodeParts,
  message,
  previousUserMessage,
  projectDataPath,
  projectId,
  route,
  showTimestamp
}: Props) => {
  const { fontSize } = useSettings()
  const isResearchClaw = route === 'researchclaw'
  const openCodeParts = useMemo(
    () => (Array.isArray(message.openCodeParts) ? message.openCodeParts : []),
    [message.openCodeParts]
  )
  const openCodeReview = useMemo(
    () =>
      extractOpenCodeReviewFromParts(openCodeParts, {
        timestamp: message.timestamp
      }),
    [message.timestamp, openCodeParts]
  )
  const aggregateOpenCodeParts = useMemo(
    () => (Array.isArray(rawAggregateOpenCodeParts) ? rawAggregateOpenCodeParts : []),
    [rawAggregateOpenCodeParts]
  )
  const aggregateOpenCodeReview = useMemo(
    () =>
      extractOpenCodeReviewFromParts(aggregateOpenCodeParts, {
        timestamp: message.timestamp
      }),
    [aggregateOpenCodeParts, message.timestamp]
  )
  const shouldRenderPendingAssistantText =
    isResearchClaw && message.role === 'assistant' && !(message.content || '').trim() && openCodeParts.length === 0
  const shouldRenderUserAttachments =
    message.role === 'user' && ((message.images?.length || 0) > 0 || (message.filePaths?.length || 0) > 0)
  const shouldRenderAssistantAttachments =
    message.role === 'assistant' && ((message.images?.length || 0) > 0 || (message.filePaths?.length || 0) > 0)
  void previousUserMessage

  const handleViewFile = useCallback(
    async (diff: OpenCodeReviewDiff, lineNumber?: number) => {
      const rawFilePath = String(diff.file || '').trim()
      if (!rawFilePath) {
        return
      }

      const workspace = projectDataPath
        ? await CodingWorkspaceGateway.getActiveWorkspace(projectId || '', projectDataPath).catch(() => null)
        : null
      const filePath =
        workspace?.kind === 'remote' ? rawFilePath : resolveLocalProjectPath(rawFilePath, projectDataPath)
      const isInsideProject = isSameOrNestedLocalPath(filePath, projectDataPath)

      const query = new URLSearchParams({
        openFile: filePath,
        token: String(Date.now())
      })
      if (typeof lineNumber === 'number' && Number.isFinite(lineNumber) && lineNumber > 0) {
        query.set('line', String(Math.floor(lineNumber)))
      }

      if (projectId) {
        if (workspace?.kind === 'remote') {
          await window.api.researchClaw.navigateMainWindow(`/project/${projectId}/coding?${query.toString()}`, {
            focus: true
          })
          return
        }

        if (!projectDataPath || isInsideProject || !isAbsoluteLocalPath(filePath)) {
          const canOpen =
            !isAbsoluteLocalPath(filePath) || (await canOpenLocalCodingFile(filePath, isTextFile).catch(() => false))
          if (canOpen) {
            await window.api.researchClaw.navigateMainWindow(`/project/${projectId}/coding?${query.toString()}`, {
              focus: true
            })
            return
          }
        }
      }

      const folderPath = isAbsoluteLocalPath(filePath) ? filePath : getDirectoryPath(filePath)
      if (folderPath) {
        await window.api.file.showInFolder(folderPath)
      }
    },
    [projectDataPath, projectId]
  )

  const body = shouldRenderPendingAssistantText ? (
    <ResearchClawAssistantPlaceholder>{RESEARCH_CLAW_ASSISTANT_PENDING_TEXT}</ResearchClawAssistantPlaceholder>
  ) : shouldRenderUserAttachments ? (
    <ProjectedUserBody>
      {message.content ? <ProjectedUserText>{message.content}</ProjectedUserText> : null}
      <OpenCodeUserAttachments images={message.images} filePaths={message.filePaths} />
    </ProjectedUserBody>
  ) : shouldRenderAssistantAttachments ? (
    <ProjectedAssistantBody>
      <OpenCodeMessageParts content={message.content} parts={openCodeParts} />
      <OpenCodeUserAttachments images={message.images} filePaths={message.filePaths} variant="generated" />
    </ProjectedAssistantBody>
  ) : undefined

  return (
    <OpenCodeTimelineMessageItem
      body={body}
      kind="parts"
      content={message.content}
      parts={openCodeParts}
      fontSize={fontSize}
      maxWidth={route === 'researchclaw' ? '100%' : '800px'}
      actionSlot={actionSlot}
      researchClaw={isResearchClaw}
      showTimestamp={showTimestamp}
      timestamp={message.timestamp}
      role={message.role}>
      {isResearchClaw && openCodeReview ? (
        <ProjectedReviewSlot>
          <OpenCodeReviewBlock review={openCodeReview} variant="inline" onViewFile={handleViewFile} />
        </ProjectedReviewSlot>
      ) : null}
      {isResearchClaw && aggregateOpenCodeReview ? (
        <ProjectedReviewSlot>
          <OpenCodeReviewBlock
            review={aggregateOpenCodeReview}
            summaryPrefix="全部文件更改"
            variant="summary"
            onViewFile={handleViewFile}
          />
        </ProjectedReviewSlot>
      ) : null}
    </OpenCodeTimelineMessageItem>
  )
}

const ProjectedReviewSlot = styled.div`
  width: 100%; min-width: 0;
`

const ProjectedUserBody = styled.div`
  width: 100%; min-width: 0;
`

const ProjectedAssistantBody = styled.div`
  width: 100%; min-width: 0;
`

const ProjectedUserText = styled.div`
  white-space: pre-wrap; word-break: break-word;
`

export default memo(OpenCodeProjectedMessageItem)
