/**
 * "Build from the last 30 days": reads the past month's conversations, says how many questions it
 * found and how many model calls filing them takes, then files them in batches. Can be stopped at
 * any point; what is not filed yet stays in the waiting list.
 */
import { loggerService } from '@logger'
import { batchCallCount, type BatchProgress, FILING_BATCH_SIZE } from '@renderer/services/mindMap/filer'
import {
  type CollectedQuestion,
  collectRecentQuestions,
  importCollectedQuestions,
  unrecordedQuestions
} from '@renderer/services/mindMap/history'
import { Button, Modal, Progress, Spin } from 'antd'
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { moduleQuickPrompts } from './modulePrompts'
import * as S from './styles'

const logger = loggerService.withContext('MindMapHistoryImport')

type Phase =
  | { name: 'collecting'; read: number; total: number }
  | { name: 'ready'; questions: CollectedQuestion[] }
  | { name: 'running'; progress: BatchProgress }
  | { name: 'done'; progress: BatchProgress; stopped: boolean }
  | { name: 'failed' }

interface Props {
  onClose: () => void
}

/** Mounted while open: starts reading the history at once. */
export default function HistoryImportDialog({ onClose }: Props) {
  const { t } = useTranslation()
  const [phase, setPhase] = useState<Phase>({ name: 'collecting', read: 0, total: 0 })
  const abort = useRef(new AbortController())

  useEffect(() => {
    const controller = abort.current
    let alive = true
    void (async () => {
      try {
        const collected = await collectRecentQuestions({
          modulePrompts: moduleQuickPrompts(),
          signal: controller.signal,
          onProgress: (read, total) => alive && setPhase({ name: 'collecting', read, total })
        })
        const fresh = await unrecordedQuestions(collected)
        if (alive && !controller.signal.aborted) setPhase({ name: 'ready', questions: fresh })
      } catch (error) {
        logger.warn('Reading past questions failed', error as Error)
        if (alive) setPhase({ name: 'failed' })
      }
    })()
    return () => {
      alive = false
      controller.abort()
    }
  }, [])

  const start = async (questions: CollectedQuestion[]) => {
    const controller = new AbortController()
    abort.current = controller
    let latest: BatchProgress = { done: 0, total: questions.length, placed: 0, skipped: 0 }
    setPhase({ name: 'running', progress: latest })
    try {
      latest = await importCollectedQuestions(questions, {
        signal: controller.signal,
        onProgress: (progress) => {
          latest = progress
          setPhase({ name: 'running', progress })
        }
      })
    } catch (error) {
      logger.warn('Filing past questions failed', error as Error)
    }
    setPhase({ name: 'done', progress: latest, stopped: controller.signal.aborted })
  }

  const close = () => {
    abort.current.abort()
    onClose()
  }

  let body: ReactNode
  let footer: ReactNode
  switch (phase.name) {
    case 'collecting':
      body = (
        <>
          <Spin size="small" />
          <p>
            {phase.total
              ? t('mindMap.import.collecting', { read: phase.read, total: phase.total })
              : t('mindMap.import.collectingStart')}
          </p>
        </>
      )
      footer = <Button onClick={close}>{t('common.cancel')}</Button>
      break
    case 'ready':
      body = (
        <p>
          {phase.questions.length
            ? t('mindMap.import.ready', {
                num: phase.questions.length,
                calls: batchCallCount(phase.questions.length),
                batch: FILING_BATCH_SIZE
              })
            : t('mindMap.import.none')}
        </p>
      )
      footer = phase.questions.length ? (
        <>
          <Button onClick={close}>{t('common.cancel')}</Button>
          <Button type="primary" onClick={() => void start(phase.questions)}>
            {t('mindMap.import.start')}
          </Button>
        </>
      ) : (
        <Button onClick={close}>{t('common.close')}</Button>
      )
      break
    case 'running': {
      const { done, total } = phase.progress
      body = (
        <>
          <Progress percent={total ? Math.round((done / total) * 100) : 0} size="small" />
          <p>{t('mindMap.import.running', { done, total })}</p>
        </>
      )
      footer = <Button onClick={() => abort.current.abort()}>{t('mindMap.import.stop')}</Button>
      break
    }
    case 'done': {
      const { placed, skipped } = phase.progress
      body = (
        <p>{phase.stopped ? t('mindMap.import.stopped', { placed }) : t('mindMap.import.done', { placed, skipped })}</p>
      )
      footer = (
        <Button type="primary" onClick={onClose}>
          {t('common.close')}
        </Button>
      )
      break
    }
    case 'failed':
      body = <p>{t('mindMap.import.failed')}</p>
      footer = <Button onClick={onClose}>{t('common.close')}</Button>
      break
  }

  return (
    <Modal
      open
      title={t('mindMap.import.title')}
      onCancel={phase.name === 'running' ? undefined : close}
      closable={phase.name !== 'running'}
      maskClosable={false}
      footer={footer}
      destroyOnHidden>
      <S.ImportBody data-testid="mindmap-import">{body}</S.ImportBody>
    </Modal>
  )
}
