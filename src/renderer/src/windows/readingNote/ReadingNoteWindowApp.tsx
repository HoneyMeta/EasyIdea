import { loggerService } from '@logger'
import AffineNoteEditor from '@renderer/components/Notes/AffineNoteEditor'
import { db } from '@renderer/databases'
import i18n from '@renderer/i18n'
import { buildReadingNoteAssetDirectory } from '@renderer/services/NoteAssetStorageService'
import { ReadingNotesService, serializeReadingNoteAffineSnapshot } from '@renderer/services/ReadingNotesService'
import type { ReadingNoteEditorMode } from '@renderer/types/readingNote'
import { Empty, Spin } from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { WindowShell } from '../shared/WindowShell'

const logger = loggerService.withContext('ReadingNoteWindowApp')

function ReadingNoteWindowContent(): React.ReactElement {
  const { t } = useTranslation()
  const params = useMemo(() => new URLSearchParams(window.location.search), [])
  const noteId = params.get('noteId') || ''
  const saveTimerRef = useRef<number | null>(null)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [editorMode, setEditorMode] = useState<ReadingNoteEditorMode>('page')
  // null = looked up and not there; undefined = still loading (useLiveQuery gives undefined until the first result)
  const note = useLiveQuery(
    async () => (noteId ? ((await ReadingNotesService.get(noteId)) ?? null) : null),
    [noteId, refreshVersion]
  )
  const noteProject = useLiveQuery(
    () => (note?.projectId ? db.projects.get(note.projectId) : undefined),
    [note?.projectId],
    undefined
  )
  const imageAssetDirectory = useMemo(
    () =>
      noteProject?.dataPath
        ? buildReadingNoteAssetDirectory({
            projectDataPath: noteProject.dataPath,
            noteId: note?.id
          })
        : '',
    [note?.id, noteProject?.dataPath]
  )

  useEffect(() => {
    const refresh = () => setRefreshVersion((value) => value + 1)
    const intervalId = window.setInterval(refresh, 1500)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)

    return () => {
      window.clearInterval(intervalId)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  useEffect(() => {
    document.title = note?.title || i18n.t('readingNote.documentTitleFallback')
  }, [note?.title])

  useEffect(() => {
    return () => {
      if (saveTimerRef.current != null) {
        window.clearTimeout(saveTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (!note?.affineSnapshotJson) {
      return
    }

    try {
      const snapshot = JSON.parse(note.affineSnapshotJson)
      setEditorMode(snapshot?.mode === 'edgeless' ? 'edgeless' : 'page')
    } catch (error) {
      logger.warn('Failed to parse note snapshot mode in standalone window', {
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }, [note?.affineSnapshotJson])

  const saveNote = useCallback(
    (markdown: string, affineSnapshotJson: string) => {
      if (!note?.id) {
        return
      }
      if (saveTimerRef.current != null) {
        window.clearTimeout(saveTimerRef.current)
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null
        void ReadingNotesService.update(note.id, {
          markdown,
          affineSnapshotJson,
          source: 'user'
        })
          .then(() => setRefreshVersion((value) => value + 1))
          .catch((error) => {
            window.toast?.error(error instanceof Error ? error.message : i18n.t('readingNote.saveFailed'))
          })
      }, 500)
    },
    [note?.id]
  )

  const updateMode = useCallback(
    (mode: ReadingNoteEditorMode) => {
      setEditorMode(mode)
      if (!note?.id) {
        return
      }
      void ReadingNotesService.update(note.id, {
        affineSnapshotJson: serializeReadingNoteAffineSnapshot(note.markdown || '', mode)
      }).catch((error) => {
        logger.warn('Failed to persist reading note editor mode', {
          error: error instanceof Error ? error.message : String(error)
        })
      })
    },
    [note]
  )

  if (!noteId) {
    return (
      <WindowEmpty>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('readingNote.missingId')} />
      </WindowEmpty>
    )
  }

  if (note === undefined) {
    return (
      <WindowLoading>
        <Spin />
        <span>{t('readingNote.loading')}</span>
      </WindowLoading>
    )
  }

  if (!note || note.deletedAt) {
    return (
      <WindowEmpty>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('readingNote.notFound')} />
      </WindowEmpty>
    )
  }

  return (
    <Shell>
      <AffineNoteEditor
        editorKey={note.id}
        noteId={note.id}
        markdown={note.markdown}
        snapshotJson={note.affineSnapshotJson}
        mode={editorMode}
        sourcePanelPlacement="hidden"
        imageAssetDirectory={imageAssetDirectory}
        onChange={saveNote}
        onModeChange={updateMode}
      />
    </Shell>
  )
}

function ReadingNoteWindowApp(): React.ReactElement {
  return (
    <WindowShell>
      <ReadingNoteWindowContent />
    </WindowShell>
  )
}

const Shell = styled.div`
  display: flex; flex: 1; min-width: 0; min-height: 0; background: var(--color-background);
`

const WindowLoading = styled.div`
  display: flex; flex: 1; align-items: center; justify-content: center; gap: 10px; color: var(--color-text-2);
`

const WindowEmpty = styled.div`
  display: flex; flex: 1; align-items: center; justify-content: center; background: var(--color-background);
`

export default ReadingNoteWindowApp
