/**
 * useProjectAutoSave hook
 * 自动将项目数据保存到 .easyidea/db_backup.json
 */
import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import {
  getProjectDataRestoreEventDetail,
  PROJECT_DATA_RESTORE_EVENT
} from '@renderer/pages/project/shared/projectDataRestoreEvents'
import { exportProjectData } from '@renderer/services/ProjectExportService'
import { useLiveQuery } from 'dexie-react-hooks'
import { debounce } from 'lodash'
import { useCallback, useEffect, useRef } from 'react'

const DEBOUNCE_MS = 3000 // 3秒防抖
const RESTORE_AUTOSAVE_SUPPRESS_MS = 5000
const SIGNATURE_FIELD_SEPARATOR = '\u001f'
const SIGNATURE_RECORD_SEPARATOR = '\u001e'
const logger = loggerService.withContext('ProjectAutoSave')

function joinSignatureFields(fields: Array<string | null | undefined>): string {
  return fields.map((field) => String(field ?? '')).join(SIGNATURE_FIELD_SEPARATOR)
}

function normalizeProjectDataPath(value?: string | null): string {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/\/+$/g, '')
    .toLowerCase()
}

/**
 * 监听项目相关数据变化并自动保存
 * @param projectId 项目ID
 */
export function useProjectAutoSave(projectId: string | undefined) {
  const saveInProgressRef = useRef(false)
  const lastSaveTimeRef = useRef(0)
  const restoreAutoSaveSuppressedUntilRef = useRef(0)

  // 监听项目相关的所有数据变化
  const project = useLiveQuery(() => (projectId ? db.projects.get(projectId) : undefined), [projectId])

  const ideaMapsSignature = useLiveQuery(async () => {
    if (!projectId) return ''
    const maps = await db.idea_maps.where('projectId').equals(projectId).toArray()
    return maps
      .map((map) =>
        joinSignatureFields([
          map.id,
          map.title,
          map.nodesJson,
          map.edgesJson,
          map.mode,
          map.referenceId,
          map.mainBranchNodeId,
          map.chatMessagesJson
        ])
      )
      .sort()
      .join(SIGNATURE_RECORD_SEPARATOR)
  }, [projectId])

  const ideaAnnotationsSignature = useLiveQuery(async () => {
    if (!projectId) return ''
    const maps = await db.idea_maps.where('projectId').equals(projectId).toArray()
    const rows: string[] = []
    for (const map of maps) {
      const annotations = await db.idea_annotations.where('mapId').equals(map.id).toArray()
      rows.push(
        ...annotations.map((annotation) =>
          joinSignatureFields([
            annotation.id,
            annotation.mapId,
            annotation.nodeId,
            annotation.content,
            annotation.originalContent
          ])
        )
      )
    }
    return rows.sort().join(SIGNATURE_RECORD_SEPARATOR)
  }, [projectId])

  const ideaSnapshotsSignature = useLiveQuery(async () => {
    if (!projectId) return ''
    const maps = await db.idea_maps.where('projectId').equals(projectId).toArray()
    const rows: string[] = []
    for (const map of maps) {
      const snapshots = await db.idea_snapshots.where('mapId').equals(map.id).toArray()
      rows.push(
        ...snapshots.map((snapshot) =>
          joinSignatureFields([
            snapshot.id,
            snapshot.mapId,
            snapshot.snapshotJson,
            snapshot.description,
            snapshot.createdAt
          ])
        )
      )
    }
    return rows.sort().join(SIGNATURE_RECORD_SEPARATOR)
  }, [projectId])

  const writingItems = useLiveQuery(
    () => (projectId ? db.writing_items.where('projectId').equals(projectId).count() : 0),
    [projectId]
  )

  const reportItems = useLiveQuery(
    () => (projectId ? db.report_items.where('projectId').equals(projectId).count() : 0),
    [projectId]
  )

  const datahubItems = useLiveQuery(
    () => (projectId ? db.datahub_items.where('projectId').equals(projectId).count() : 0),
    [projectId]
  )

  const references = useLiveQuery(
    () => (projectId ? db.references.where('projectId').equals(projectId).count() : 0),
    [projectId]
  )

  const authors = useLiveQuery(
    () => (projectId ? db.authors.where('projectId').equals(projectId).count() : 0),
    [projectId]
  )

  // 执行保存
  const doSave = useCallback(async () => {
    if (!projectId || !project?.dataPath || saveInProgressRef.current) {
      return
    }

    if (Date.now() < restoreAutoSaveSuppressedUntilRef.current) {
      return
    }

    // 避免过于频繁的保存
    const now = Date.now()
    if (now - lastSaveTimeRef.current < 1000) {
      return
    }

    saveInProgressRef.current = true
    lastSaveTimeRef.current = now

    try {
      await exportProjectData(projectId)
      logger.info('Project data saved to .easyidea/db_backup.json')
    } catch (error) {
      logger.error('Failed to save project data', error as Error)
    } finally {
      saveInProgressRef.current = false
    }
  }, [projectId, project?.dataPath])

  // 防抖保存
  const debouncedSave = useCallback(
    debounce(() => {
      doSave()
    }, DEBOUNCE_MS),
    [doSave]
  )

  useEffect(() => {
    const handleProjectDataRestore = (event: Event) => {
      const detail = getProjectDataRestoreEventDetail(event)
      if (!detail) {
        return
      }

      const dataPathMatches =
        detail.dataPath &&
        project?.dataPath &&
        normalizeProjectDataPath(detail.dataPath) === normalizeProjectDataPath(project.dataPath)
      if (detail.projectId && detail.projectId !== projectId && !dataPathMatches) {
        return
      }
      if (!detail.projectId && !dataPathMatches) {
        return
      }

      restoreAutoSaveSuppressedUntilRef.current = Date.now() + RESTORE_AUTOSAVE_SUPPRESS_MS
      debouncedSave.cancel()
    }

    window.addEventListener(PROJECT_DATA_RESTORE_EVENT, handleProjectDataRestore)
    return () => window.removeEventListener(PROJECT_DATA_RESTORE_EVENT, handleProjectDataRestore)
  }, [debouncedSave, project?.dataPath, projectId])

  // 监听数据变化触发保存
  useEffect(() => {
    if (!projectId || !project?.dataPath) return

    if (Date.now() < restoreAutoSaveSuppressedUntilRef.current) {
      return
    }

    // 首次加载时不触发保存
    if (lastSaveTimeRef.current === 0) {
      lastSaveTimeRef.current = Date.now()
      return
    }

    debouncedSave()
  }, [
    projectId,
    project?.dataPath,
    project?.updatedAt,
    ideaMapsSignature,
    ideaAnnotationsSignature,
    ideaSnapshotsSignature,
    writingItems,
    reportItems,
    datahubItems,
    references,
    authors,
    debouncedSave
  ])

  // 组件卸载时立即保存
  useEffect(() => {
    return () => {
      debouncedSave.cancel()
      if (projectId && project?.dataPath) {
        if (Date.now() < restoreAutoSaveSuppressedUntilRef.current) {
          return
        }
        // 同步保存（尽力而为）；项目刚被删除时没有可保存的内容
        void db.projects
          .get(projectId)
          .then((stillThere) => (stillThere ? exportProjectData(projectId) : undefined))
          .catch((error) => logger.error('Failed to save project data on unmount', error as Error))
      }
    }
  }, [projectId, project?.dataPath, debouncedSave])

  // 手动触发保存
  const saveNow = useCallback(async () => {
    debouncedSave.cancel()
    await doSave()
  }, [debouncedSave, doSave])

  return { saveNow }
}
