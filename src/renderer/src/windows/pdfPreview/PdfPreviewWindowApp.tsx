import { type PdfAiChangeRecord, type PdfAnnotationRecord } from '@renderer/components/Preview'
import {
  addPdfAnnotationComment,
  buildPdfAnnotationAnchorKey,
  deletePdfAnnotationComment,
  filterPdfAiChangesByPath,
  filterPdfAnnotationsByPath,
  parsePdfAiChangesJson,
  parsePdfAnnotationsJson,
  removePdfAiChangesByIds,
  serializePdfAiChanges,
  serializePdfAnnotations,
  setPdfAnnotationsApplyState,
  updatePdfAnnotationComment,
  upsertPdfAnnotation
} from '@renderer/components/Preview/pdfAnnotationUtils'
import PdfPreview from '@renderer/components/Preview/PdfPreview'
import type { PdfPreviewClickPayload, PdfPreviewSelectionPayload } from '@renderer/components/Preview/pdfPreviewTypes'
import { db } from '@renderer/databases'
import i18n from '@renderer/i18n'
import { buildPdfAnnotationApplyPrompt, type PdfAnnotationApplyContext } from '@shared/writingPdfPreview'
import { Button, Empty, Input, Typography } from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import { v4 as uuid } from 'uuid'

import { WindowShell } from '../shared/WindowShell'

const buildPreviewFileUrl = (filePath: string) => `file://${filePath.split('\\').join('/')}?t=${Date.now()}`

interface ComposerState extends PdfPreviewSelectionPayload {
  sourceLabel: string
}

interface SourceLocation {
  inputPath: string | null
  line: number | null
  label: string
}

function getFileExtension(filePath: string): string {
  return filePath.split('.').pop()?.toLowerCase() || ''
}

function normalizeExternalPath(value?: string | null): string {
  return (value || '').replace(/\\/g, '/').replace(/\/+$/, '')
}

function isNavigableWritingSourcePath(filePath?: string | null): boolean {
  const ext = getFileExtension(filePath || '')
  return ['tex', 'bib'].includes(ext)
}

function buildPdfAnnotationApplyMessage(
  annotations: PdfAnnotationRecord[],
  options?: { itemId?: string | null; pdfPath?: string | null }
): string {
  return buildPdfAnnotationApplyPrompt(
    annotations.map((annotation) => ({
      id: annotation.id,
      sourceLabel: annotation.sourceLabel || `${annotation.pdfPath}:P${annotation.pageNumber}`,
      text: annotation.text,
      comments: annotation.comments.map((comment) => comment.content)
    })),
    {
      itemId: options?.itemId,
      pdfPath: options?.pdfPath,
      commitToolName: 'writing_commit_pdf_annotation_changes'
    }
  )
}

function PdfPreviewWindowContent(): React.ReactElement {
  const { t } = useTranslation()
  const params = useMemo(() => new URLSearchParams(window.location.search), [])
  const projectId = params.get('projectId') || ''
  const itemId = params.get('itemId') || ''
  const pdfPath = params.get('pdfPath') || ''
  const filePath = params.get('filePath')
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [pdfReloadVersion, setPdfReloadVersion] = useState(0)
  const [fileUrl, setFileUrl] = useState(() => (pdfPath ? buildPreviewFileUrl(pdfPath) : ''))
  const writingItem = useLiveQuery(() => (itemId ? db.writing_items.get(itemId) : undefined), [itemId, refreshVersion])
  const currentPdfAnnotations = useMemo(
    () => filterPdfAnnotationsByPath(parsePdfAnnotationsJson(writingItem?.pdfAnnotationsJson), pdfPath),
    [pdfPath, writingItem?.pdfAnnotationsJson]
  )
  const currentPdfAiChanges = useMemo(
    () => filterPdfAiChangesByPath(parsePdfAiChangesJson(writingItem?.pdfAiChangesJson), pdfPath),
    [pdfPath, writingItem?.pdfAiChangesJson]
  )
  const [composer, setComposer] = useState<ComposerState | null>(null)
  const [instruction, setInstruction] = useState('')
  const [sending, setSending] = useState(false)
  const [applyingAnnotations, setApplyingAnnotations] = useState(false)
  const lastSyncedLocationRef = useRef<string | null>(null)
  const previewMetricsRef = useRef<{ aiChangeCount: number; hasApplying: boolean } | null>(null)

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
    const fileName = pdfPath.split(/[\\/]/).pop() || i18n.t('pdfPreview.documentTitleFallback')
    document.title = i18n.t('pdfPreview.documentTitle', { name: fileName })
  }, [pdfPath])

  useEffect(() => {
    setFileUrl(pdfPath ? buildPreviewFileUrl(pdfPath) : '')
  }, [pdfPath, pdfReloadVersion])

  useEffect(() => {
    lastSyncedLocationRef.current = null
  }, [itemId, pdfPath, projectId])

  useEffect(() => {
    const nextMetrics = {
      aiChangeCount: currentPdfAiChanges.length,
      hasApplying: currentPdfAnnotations.some((annotation) => annotation.applyState === 'applying')
    }
    const previousMetrics = previewMetricsRef.current
    if (
      previousMetrics?.hasApplying &&
      !nextMetrics.hasApplying &&
      nextMetrics.aiChangeCount > previousMetrics.aiChangeCount
    ) {
      setPdfReloadVersion((value) => value + 1)
    }
    previewMetricsRef.current = nextMetrics
  }, [currentPdfAiChanges.length, currentPdfAnnotations])

  const persistPdfPreviewState = useCallback(
    async (
      updater: (state: { annotations: PdfAnnotationRecord[]; aiChanges: PdfAiChangeRecord[] }) => {
        annotations?: PdfAnnotationRecord[]
        aiChanges?: PdfAiChangeRecord[]
      }
    ) => {
      if (!itemId) {
        return
      }

      const item = await db.writing_items.get(itemId)
      if (!item) {
        return
      }

      const currentAnnotations = parsePdfAnnotationsJson(item.pdfAnnotationsJson)
      const currentAiChanges = parsePdfAiChangesJson(item.pdfAiChangesJson)
      const nextState = updater({
        annotations: currentAnnotations,
        aiChanges: currentAiChanges
      })

      await db.writing_items.update(itemId, {
        pdfAnnotationsJson: serializePdfAnnotations(nextState.annotations ?? currentAnnotations),
        pdfAiChangesJson: serializePdfAiChanges(nextState.aiChanges ?? currentAiChanges)
      })
    },
    [itemId]
  )

  const persistPdfAnnotations = useCallback(
    async (updater: (records: PdfAnnotationRecord[]) => PdfAnnotationRecord[]) => {
      await persistPdfPreviewState(({ annotations, aiChanges }) => ({
        annotations: updater(annotations),
        aiChanges
      }))
    },
    [persistPdfPreviewState]
  )

  const persistPdfAiChanges = useCallback(
    async (updater: (records: PdfAiChangeRecord[]) => PdfAiChangeRecord[]) => {
      await persistPdfPreviewState(({ annotations, aiChanges }) => ({
        annotations,
        aiChanges: updater(aiChanges)
      }))
    },
    [persistPdfPreviewState]
  )

  const getLatestPdfAnnotationsForApply = useCallback(async () => {
    if (!itemId) {
      return [] as PdfAnnotationRecord[]
    }

    const item = await db.writing_items.get(itemId)
    return filterPdfAnnotationsByPath(parsePdfAnnotationsJson(item?.pdfAnnotationsJson), pdfPath)
  }, [itemId, pdfPath])

  const resolveSourceLocation = useCallback(
    async (payload: PdfPreviewClickPayload): Promise<SourceLocation> => {
      const candidates = [
        { x: payload.x, y: payload.y },
        { x: payload.x, y: Math.max(0, payload.y - 4) },
        { x: payload.x, y: payload.y + 4 },
        { x: Math.max(0, payload.x - 4), y: payload.y },
        { x: payload.x + 4, y: payload.y }
      ]

      for (const candidate of candidates) {
        const result = await window.api.latex
          .inverseSearch(pdfPath, payload.pageNumber, candidate.x, candidate.y)
          .catch(() => null)
        if (result?.success && result.inputPath && result.line) {
          return {
            inputPath: result.inputPath,
            line: result.line,
            label: `${result.inputPath}:L${result.line}`
          }
        }
      }

      return {
        inputPath: null,
        line: null,
        label: `${pdfPath}:P${payload.pageNumber}`
      }
    },
    [pdfPath]
  )

  const resolveSelectionSourceLabel = useCallback(
    async (payload: PdfPreviewSelectionPayload): Promise<string> => {
      const sourceLocation = await resolveSourceLocation(payload)
      return sourceLocation.label
    },
    [resolveSourceLocation]
  )

  const syncPdfPreviewToWorkspace = useCallback(
    async (payload: PdfPreviewClickPayload, options?: { allowOpen?: boolean }) => {
      const allowOpen = options?.allowOpen ?? true
      const sourceLocation = await resolveSourceLocation(payload)
      if (
        !sourceLocation.inputPath ||
        !sourceLocation.line ||
        !isNavigableWritingSourcePath(sourceLocation.inputPath)
      ) {
        return
      }

      const syncKey = `${sourceLocation.inputPath}:${sourceLocation.line}`
      if (lastSyncedLocationRef.current === syncKey) {
        return
      }

      if (!allowOpen && normalizeExternalPath(filePath) !== normalizeExternalPath(sourceLocation.inputPath)) {
        return
      }

      const synced = await window.api.writing
        .requestWorkspaceFocus({
          projectId,
          itemId,
          filePath: sourceLocation.inputPath,
          lineNumber: sourceLocation.line
        })
        .catch(() => false)

      if (synced) {
        lastSyncedLocationRef.current = syncKey
      }
    },
    [filePath, itemId, projectId, resolveSourceLocation]
  )

  const syncPdfPreviewViewportToWorkspace = useCallback(
    async (payload: PdfPreviewClickPayload) => {
      await syncPdfPreviewToWorkspace(payload, { allowOpen: false })
    },
    [syncPdfPreviewToWorkspace]
  )

  const handleSelectionAction = async (payload: PdfPreviewSelectionPayload) => {
    const sourceLabel = await resolveSelectionSourceLabel(payload)

    setInstruction('')
    setComposer({
      ...payload,
      sourceLabel
    })
  }

  const handleAddAnnotation = useCallback(
    async (payload: PdfPreviewSelectionPayload, comment: string) => {
      if (!itemId || !pdfPath || !comment.trim()) {
        return
      }

      const sourceLocation = await resolveSourceLocation(payload)
      const now = new Date().toISOString()
      const nextRecord: PdfAnnotationRecord = {
        id: uuid(),
        pdfPath,
        pageNumber: payload.pageNumber,
        x: payload.x,
        y: payload.y,
        text: payload.text.trim(),
        rects: payload.rects,
        anchorKey: buildPdfAnnotationAnchorKey(payload, sourceLocation.inputPath, sourceLocation.line),
        sourceLabel: sourceLocation.label,
        sourceInputPath: sourceLocation.inputPath,
        sourceLine: sourceLocation.line,
        comments: [
          {
            id: uuid(),
            content: comment.trim(),
            createdAt: now
          }
        ],
        applyState: 'idle',
        createdAt: now,
        updatedAt: now
      }

      await persistPdfAnnotations((records) => upsertPdfAnnotation(records, nextRecord))
    },
    [itemId, pdfPath, persistPdfAnnotations, resolveSourceLocation]
  )

  const handleAddAnnotationComment = useCallback(
    async (annotationId: string, content: string) => {
      if (!pdfPath || !content.trim()) {
        return
      }

      const now = new Date().toISOString()
      await persistPdfAnnotations((records) =>
        addPdfAnnotationComment(records, pdfPath, annotationId, {
          id: uuid(),
          content: content.trim(),
          createdAt: now,
          updatedAt: now
        })
      )
    },
    [pdfPath, persistPdfAnnotations]
  )

  const handleUpdateAnnotationComment = useCallback(
    async (annotationId: string, commentId: string, content: string) => {
      if (!pdfPath || !content.trim()) {
        return
      }

      await persistPdfAnnotations((records) =>
        updatePdfAnnotationComment(records, pdfPath, annotationId, commentId, content.trim())
      )
    },
    [pdfPath, persistPdfAnnotations]
  )

  const handleDeleteAnnotationComment = useCallback(
    async (annotationId: string, commentId: string) => {
      if (!pdfPath) {
        return
      }

      await persistPdfAnnotations((records) => deletePdfAnnotationComment(records, pdfPath, annotationId, commentId))
    },
    [pdfPath, persistPdfAnnotations]
  )

  const handleDeleteAiChange = useCallback(
    async (changeId: string) => {
      if (!pdfPath) {
        return
      }

      await persistPdfAiChanges((records) => removePdfAiChangesByIds(records, pdfPath, [changeId]))
    },
    [pdfPath, persistPdfAiChanges]
  )

  const handleApplyAnnotations = useCallback(async () => {
    const latestAnnotations = await getLatestPdfAnnotationsForApply()
    if (!latestAnnotations.length) {
      window.toast?.info?.(i18n.t('pdfPreview.noAnnotationsToApply'))
      return
    }

    const primaryAnnotation = latestAnnotations[0]
    const annotationIds = latestAnnotations.map((annotation) => annotation.id)
    const pdfAnnotationApply: PdfAnnotationApplyContext = {
      pdfPath,
      annotationIds
    }

    setApplyingAnnotations(true)
    await persistPdfAnnotations((records) => setPdfAnnotationsApplyState(records, pdfPath, annotationIds, 'applying'))

    try {
      const assistantInternalSystemPrompt = buildPdfAnnotationApplyMessage(latestAnnotations, {
        itemId,
        pdfPath
      })
      const sent = await window.api.writing.requestWorkspaceFocus({
        projectId,
        itemId,
        filePath: primaryAnnotation?.sourceInputPath ?? filePath ?? undefined,
        pdfPath,
        showPdfPreview: true,
        assistantInput: i18n.t('pdfPreview.applyAnnotationsAssistantInput'),
        assistantInternalSystemPrompt,
        assistantAutoSend: true,
        assistantMode: 'vibe',
        lineNumber: primaryAnnotation?.sourceLine ?? undefined,
        pdfAnnotationApply,
        focusMainWindow: true
      })

      if (!sent) {
        throw new Error(i18n.t('pdfPreview.sendAnnotationsFailed'))
      }

      window.toast?.success?.(i18n.t('pdfPreview.annotationsSent'))
    } catch (error) {
      await persistPdfAnnotations((records) => setPdfAnnotationsApplyState(records, pdfPath, annotationIds, 'idle'))
      window.toast?.error?.(error instanceof Error ? error.message : i18n.t('pdfPreview.sendAnnotationFailed'))
    } finally {
      setApplyingAnnotations(false)
    }
  }, [filePath, getLatestPdfAnnotationsForApply, itemId, pdfPath, projectId, persistPdfAnnotations])

  const handleSend = async () => {
    if (!composer || sending) {
      return
    }

    setSending(true)
    try {
      const sent = await window.api.writing.sendPdfSelectionToAssistant({
        projectId,
        itemId,
        pdfPath,
        filePath,
        pageNumber: composer.pageNumber,
        text: composer.text,
        x: composer.x,
        y: composer.y,
        prompt: instruction
      })

      if (!sent) {
        throw new Error(i18n.t('pdfPreview.sendToAssistantFailed'))
      }

      window.toast?.success?.(i18n.t('pdfPreview.sentToAssistant'))
      setComposer(null)
      setInstruction('')
    } catch (error) {
      window.toast?.error?.(error instanceof Error ? error.message : i18n.t('pdfPreview.sendFailed'))
    } finally {
      setSending(false)
    }
  }

  if (!projectId || !itemId || !pdfPath || !fileUrl) {
    return (
      <Shell>
        <Empty description={t('pdfPreview.missingContext')} />
      </Shell>
    )
  }

  return (
    <Shell>
      <PreviewPane>
        <PdfPreview
          fileUrl={fileUrl}
          annotations={currentPdfAnnotations}
          aiChanges={currentPdfAiChanges}
          onPageClick={syncPdfPreviewToWorkspace}
          onSelectionSync={syncPdfPreviewToWorkspace}
          onViewportSync={syncPdfPreviewViewportToWorkspace}
          onAddAnnotation={handleAddAnnotation}
          onAddAnnotationComment={handleAddAnnotationComment}
          onUpdateAnnotationComment={handleUpdateAnnotationComment}
          onDeleteAnnotationComment={handleDeleteAnnotationComment}
          onDeleteAiChange={handleDeleteAiChange}
          onApplyAnnotations={handleApplyAnnotations}
          applyAnnotationsDisabled={
            applyingAnnotations || currentPdfAnnotations.some((annotation) => annotation.applyState === 'applying')
          }
          showZoomUsageHint
          selectionActionLabel={t('pdfPreview.selectionActionLabel')}
          onSelectionAction={handleSelectionAction}
          showStandaloneButton={false}
          viewerMode="standalone"
        />
      </PreviewPane>
      {composer && (
        <ComposerOverlay>
          <ComposerCard>
            <Typography.Text strong>{t('pdfPreview.source')}</Typography.Text>
            <MetaLine>{composer.sourceLabel}</MetaLine>
            <Typography.Text strong>{t('pdfPreview.selectedText')}</Typography.Text>
            <ReadOnlyArea value={composer.text} autoSize={{ minRows: 3, maxRows: 8 }} readOnly />
            <Typography.Text strong>{t('pdfPreview.editRequirement')}</Typography.Text>
            <Input.TextArea
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              autoSize={{ minRows: 3, maxRows: 8 }}
              placeholder={t('pdfPreview.instructionPlaceholder')}
            />
            <ButtonRow>
              <Button size="small" onClick={() => setComposer(null)} disabled={sending}>
                {t('pdfPreview.cancel')}
              </Button>
              <Button type="primary" size="small" loading={sending} onClick={() => void handleSend()}>
                {t('pdfPreview.sendToAssistant')}
              </Button>
            </ButtonRow>
          </ComposerCard>
        </ComposerOverlay>
      )}
    </Shell>
  )
}

function PdfPreviewWindow(): React.ReactElement {
  return (
    <WindowShell>
      <PdfPreviewWindowContent />
    </WindowShell>
  )
}

const Shell = styled.div`
  position: relative; display: flex; flex: 1; width: 100%; height: 100%; min-width: 0; min-height: 0;
  overflow: hidden; background: var(--color-background);
`

const PreviewPane = styled.div`
  flex: 1; width: 100%; min-width: 0; min-height: 0; display: flex; overflow: hidden;

  > * { flex: 1; min-width: 0; min-height: 0; }
`

const ComposerOverlay = styled.div`
  position: absolute; inset: 0; z-index: 20; display: flex; align-items: center; justify-content: center;
  padding: 16px; background: rgba(15, 23, 32, 0.16);
`

const ComposerCard = styled.div`
  display: flex; flex-direction: column; gap: 8px; width: min(520px, calc(100vw - 32px));
  max-height: min(70vh, calc(100vh - 32px)); padding: 14px; border-radius: 12px;
  border: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-background) 92%, #ffffff 8%);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18); overflow: auto;
`

const MetaLine = styled.div`
  padding: 6px 8px; border-radius: 8px; background: var(--color-background-soft); color: var(--color-text-2);
  font-size: 12px; word-break: break-all;
`

const ReadOnlyArea = styled(Input.TextArea)`
  textarea { resize: none; }
`

const ButtonRow = styled.div`
  display: flex; justify-content: flex-end; gap: 8px;
`

export default PdfPreviewWindow
