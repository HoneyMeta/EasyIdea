import { ArrowClockwise, ArrowLeft, CaretLeft, CaretRight, Pause, Play, Stop } from '@phosphor-icons/react'
import { Navbar, NavbarCenter } from '@renderer/components/app/Navbar'
import CustomCollapse from '@renderer/components/CustomCollapse'
import { db } from '@renderer/databases'
import { useProject } from '@renderer/hooks/useProjects'
import ModuleChatPanel from '@renderer/pages/project/shared/ModuleChatPanel'
import { loggerService } from '@renderer/services/LoggerService'
import type {
  JournalSubmissionAskField,
  JournalSubmissionConsoleMessage,
  JournalSubmissionPendingAction,
  JournalSubmissionPendingAskAction,
  JournalSubmissionPendingWaitAction,
  JournalSubmissionPreflight,
  JournalSubmissionSession
} from '@renderer/types/easyidea'
import { Alert, Button, Card, Checkbox, Empty, Form, Input, message, Modal, Select, Space, Spin, Tabs, Tag } from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import type { WebviewTag } from 'electron'
import type { FC } from 'react'
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'
import styled from 'styled-components'

import {
  clearSubmissionBrowserReady,
  getSubmissionRuntimeState,
  hasActiveSubmissionRuntime,
  markSubmissionBrowserReady,
  prepareAndMaybeAskSubmissionStart,
  registerSubmissionBrowserHandle,
  requestPauseSubmissionAutomation,
  resolvePendingSubmissionAction,
  startSubmissionAutomation,
  stopSubmissionAutomation
} from './journalSubmissionRuntime'
import {
  appendSubmissionConsoleMessage,
  buildPreflightAskAction,
  buildSubmissionErrorDetail,
  createSubmissionConsoleMessage,
  getSubmissionArtifacts,
  getSubmissionMessages,
  getSubmissionPendingAction,
  getSubmissionPreflight,
  JOURNAL_SUBMISSION_PHASE_LABELS,
  JOURNAL_SUBMISSION_STATUS_LABELS,
  normalizeSubmissionErrorMessage,
  runJournalSubmissionPreflight,
  setSubmissionPendingAction,
  updateSubmissionSession
} from './journalSubmissionService'

const logger = loggerService.withContext('JournalSubmissionPage')

const ENGINE_PREPARING_TITLE = '准备投稿引擎'

const SUBMISSION_CONSOLE_COLLAPSE_STYLE = {
  width: '100%',
  background: 'var(--journal-submission-collapse-background)',
  border: '1px solid var(--journal-submission-surface-border)',
  borderRadius: '14px',
  overflow: 'hidden'
}

const SUBMISSION_CONSOLE_COLLAPSE_STYLES = {
  header: {
    padding: '10px 12px',
    alignItems: 'center',
    background: 'var(--journal-submission-collapse-header-background)'
  },
  body: {
    padding: '0 12px 12px',
    background: 'var(--journal-submission-collapse-body-background)',
    borderTop: '1px solid var(--journal-submission-collapse-divider)'
  }
}

interface JournalSubmissionPageContentProps {
  projectId?: string

  sessionId?: string

  active?: boolean
}

type SubmissionSidebarTabKey = 'console' | 'assist'

interface SubmissionSelectedElementContext {
  id: string

  label: string

  prompt: string
}

interface SubmissionBrowserState {
  currentUrl: string

  canGoBack: boolean

  canGoForward: boolean

  isLoading: boolean
}

interface SubmissionWebviewHandle {
  captureSelectionContext: () => Promise<SubmissionSelectedElementContext | null>

  goBack: () => void

  goForward: () => void

  reload: () => void

  navigate: (url: string) => void

  runAutomationTool: (toolName: string, args: Record<string, any>) => Promise<any>
}

export const JournalSubmissionPageContent: FC<JournalSubmissionPageContentProps> = ({
  projectId,

  sessionId,

  active = true
}) => {
  const { t } = useTranslation()

  const navigate = useNavigate()

  const { project } = useProject(projectId)

  const [messageApi, messageContextHolder] = message.useMessage()

  const [modalApi, modalContextHolder] = Modal.useModal()

  const [submittingAsk, setSubmittingAsk] = useState(false)

  const [enginePreparingText, setEnginePreparingText] = useState<string | null>(null)

  const [clockNow, setClockNow] = useState(() => Date.now())

  const [sidebarTabKey, setSidebarTabKey] = useState<SubmissionSidebarTabKey>('console')

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)

  const [selectedElementContext, setSelectedElementContext] = useState<SubmissionSelectedElementContext | null>(null)

  const [browserState, setBrowserState] = useState<SubmissionBrowserState>({
    currentUrl: 'about:blank',

    canGoBack: false,

    canGoForward: false,

    isLoading: false
  })

  const [addressDraft, setAddressDraft] = useState('about:blank')

  const [addressEditing, setAddressEditing] = useState(false)

  const submissionWebviewRef = useRef<SubmissionWebviewHandle | null>(null)

  const startupStopRequestedRef = useRef<string | null>(null)

  const session = useLiveQuery(
    async () => {
      if (!sessionId) {
        return null
      }

      return (await db.journal_submission_sessions.get(sessionId)) ?? null
    },

    [sessionId],

    undefined
  )

  useEffect(() => {
    if (!session) {
      return
    }

    if (session.preflightJson || session.pendingActionJson || session.status !== 'idle') {
      return
    }

    void (async () => {
      try {
        const refreshed = await runJournalSubmissionPreflight(session.id)

        const askAction = await buildPreflightAskAction(refreshed)

        if (askAction) {
          await setSubmissionPendingAction(refreshed.id, askAction, 'waiting_user')
        }
      } catch (error) {
        logger.error('Failed to initialize submission preflight confirmation', error as Error)
      }
    })()
  }, [session])

  const messages = useMemo(() => getSubmissionMessages(session), [session])

  const artifacts = useMemo(() => getSubmissionArtifacts(session), [session])

  const preflight = useMemo(() => getSubmissionPreflight(session), [session])

  const pendingAction = useMemo(() => getSubmissionPendingAction(session), [session])

  const runtimeState = useMemo(() => (session ? getSubmissionRuntimeState(session.id) : null), [session])

  const runtimeActive = useMemo(() => (session ? hasActiveSubmissionRuntime(session.id) : false), [session])

  const latestGoal = useMemo(() => findLatestMessage(messages, ['goal']), [messages])

  const latestStep = useMemo(() => findLatestMessage(messages, ['step']), [messages])

  const latestTool = useMemo(() => findLatestMessage(messages, ['tool']), [messages])

  const latestError = useMemo(() => findLatestMessage(messages, ['error']), [messages])

  const latestSystem = useMemo(() => findLatestMessage(messages, ['system', 'warning', 'error', 'success']), [messages])

  const latestFailureMessage = useMemo(() => latestError || latestSystem, [latestError, latestSystem])

  const currentUrl = browserState.currentUrl || session?.currentUrl || artifacts.bootstrapUrl || 'about:blank'

  const currentUrlLabel = useMemo(() => formatDisplayUrl(currentUrl, t), [currentUrl, t])

  const effectiveRunning = Boolean(session && session.status === 'running' && runtimeActive)

  const askAction = pendingAction?.kind === 'ask' ? pendingAction : null

  const waitAction = pendingAction?.kind === 'wait_user_operation' ? pendingAction : null

  const showWaitDialog = Boolean(waitAction && !waitAction.confirmedAt)

  const showResumeFloatingButton = Boolean(waitAction?.confirmedAt)

  const isPreparingEngine = Boolean(enginePreparingText)

  useEffect(() => {
    const shouldTick = Boolean(isPreparingEngine || session?.status === 'running' || waitAction || askAction)

    if (!shouldTick) {
      return
    }

    setClockNow(Date.now())

    const timer = window.setInterval(() => {
      setClockNow(Date.now())
    }, 1000)

    return () => {
      window.clearInterval(timer)
    }
  }, [askAction, isPreparingEngine, session?.status, waitAction])

  const activeAction = useMemo(() => {
    if (!session) {
      return {
        label: t('journals.submission.action_not_started'),
        text: t('journals.submission.action_waiting_session'),
        startedAt: null as string | null,
        loading: false
      }
    }

    if (isPreparingEngine) {
      const preparingMessage = [...messages].reverse().find((item) => item.title === ENGINE_PREPARING_TITLE)

      return {
        label: t('journals.submission.action_preparing'),

        text: enginePreparingText || t('journals.submission.preparing_engine'),

        startedAt: preparingMessage?.createdAt || session.updatedAt || session.createdAt,

        loading: true
      }
    }

    if (waitAction) {
      const waitingMessage = findLatestMessage(messages, ['waiting', 'system'])

      return {
        label: waitAction.confirmedAt
          ? t('journals.submission.action_wait_continue')
          : t('journals.submission.action_wait_user'),

        text: waitAction.confirmedAt ? t('journals.submission.manual_done_resume') : waitAction.waitReason,

        startedAt: waitAction.confirmedAt || waitingMessage?.createdAt || session.updatedAt || session.createdAt,

        loading: !waitAction.confirmedAt
      }
    }

    if (askAction) {
      const askMessage = findLatestMessage(messages, ['waiting', 'warning'])

      return {
        label: t('journals.submission.action_wait_confirm'),

        text: askAction.title,

        startedAt: askMessage?.createdAt || session.updatedAt || session.createdAt,

        loading: false
      }
    }

    if (session.status === 'running') {
      const actionMessage = latestStep || latestGoal || latestTool || latestSystem

      return {
        label: t('journals.submission.action_running'),

        text: actionMessage?.text || t('journals.submission.executing_flow'),

        startedAt: actionMessage?.createdAt || session.updatedAt || session.createdAt,

        loading: true
      }
    }

    if (session.status === 'paused') {
      return {
        label: t('journals.submission.action_paused'),

        text: latestStep?.text || t('journals.submission.automation_paused'),

        startedAt: latestStep?.createdAt || session.updatedAt || session.createdAt,

        loading: false
      }
    }

    if (session.status === 'completed') {
      return {
        label: t('journals.submission.action_completed'),

        text: latestStep?.text || latestGoal?.text || t('journals.submission.flow_completed'),

        startedAt: latestStep?.createdAt || session.updatedAt || session.createdAt,

        loading: false
      }
    }

    if (session.status === 'failed') {
      return {
        label: t('journals.submission.action_failed'),

        text: latestFailureMessage?.text || t('journals.submission.flow_failed'),

        startedAt: latestFailureMessage?.createdAt || session.updatedAt || session.createdAt,

        loading: false
      }
    }

    if (session.status === 'stopped') {
      return {
        label: t('journals.submission.action_stopped'),

        text: latestStep?.text || t('journals.submission.automation_stopped'),

        startedAt: latestStep?.createdAt || session.updatedAt || session.createdAt,

        loading: false
      }
    }

    return {
      label: t('journals.submission.action_standby'),

      text: t('journals.submission.waiting_start_ai'),

      startedAt: session.updatedAt || session.createdAt,

      loading: false
    }
  }, [
    askAction,

    enginePreparingText,

    isPreparingEngine,

    latestFailureMessage,

    latestGoal,

    latestStep,

    latestSystem,

    latestTool,

    messages,

    session,

    t,

    waitAction
  ])

  const activeActionElapsed = useMemo(
    () => formatSubmissionElapsed(activeAction.startedAt, clockNow, t),

    [activeAction.startedAt, clockNow, t]
  )

  const webviewInteractionLocked = Boolean(askAction || showWaitDialog)

  const webviewLockedReason = askAction
    ? t('journals.submission.locked_confirm_first')
    : showWaitDialog
      ? t('journals.submission.locked_manual_first')
      : null

  const assistSelectedContextItems = useMemo(
    () =>
      selectedElementContext
        ? [{ id: selectedElementContext.id, label: selectedElementContext.label, type: 'custom' as const }]
        : [
            {
              id: `${session?.id || 'submission'}-page`,
              label: t('journals.submission.current_page_label', { url: currentUrlLabel }),
              type: 'custom' as const
            }
          ],

    [currentUrlLabel, selectedElementContext, session?.id, t]
  )

  const canStart = Boolean(
    session && !effectiveRunning && !askAction && !waitAction && !isPreparingEngine && sidebarTabKey !== 'assist'
  )

  const canPause = Boolean(session && runtimeActive && session.status === 'running')

  const canStop = Boolean(session && session.status !== 'completed')

  useEffect(() => {
    if (addressEditing) {
      return
    }

    setAddressDraft(getAddressBarValue(currentUrl))
  }, [addressEditing, currentUrl])

  useEffect(() => {
    return () => {
      if (sessionId) {
        startupStopRequestedRef.current = sessionId

        void stopSubmissionAutomation(sessionId)
      }
    }
  }, [sessionId])

  const stopDanglingSubmissionSessions = useCallback(async (primarySessionId?: string) => {
    const targetIds = new Set<string>()

    if (primarySessionId) {
      targetIds.add(primarySessionId)
    }

    const allSessions = await db.journal_submission_sessions.toArray()

    allSessions

      .filter((item) => item.status === 'running' || item.status === 'paused' || item.status === 'waiting_user')

      .forEach((item) => targetIds.add(item.id))

    let stoppedCount = 0

    for (const targetId of targetIds) {
      try {
        await stopSubmissionAutomation(targetId)

        stoppedCount += 1
      } catch (error) {
        logger.warn('Failed to stop submission automation session', error as Error, { targetId })
      }
    }

    return stoppedCount
  }, [])

  const handleBrowserNavigateSubmit = useCallback(() => {
    if (isInternalSubmissionBootstrapUrl(currentUrl) && addressDraft.trim() === getAddressBarValue(currentUrl)) {
      setAddressEditing(false)

      return
    }

    const target = normalizeBrowserTarget(addressDraft)

    if (!target) {
      return
    }

    setAddressEditing(false)

    setAddressDraft(target)

    submissionWebviewRef.current?.navigate(target)
  }, [addressDraft, currentUrl])

  const handleBack = useCallback(() => {
    navigate(projectId ? `/project/${projectId}/journals` : '/projects')
  }, [projectId, navigate])

  const showStartError = useCallback(
    (error: unknown) => {
      const text = normalizeSubmissionErrorMessage(error)

      const detail = buildSubmissionErrorDetail(error)

      if (
        text.includes('\u6295\u7a3f\u5f15\u64ce\u51c6\u5907\u5931\u8d25') ||
        text.includes('\u6295\u7a3f\u5f15\u64ce\u542f\u52a8\u5931\u8d25')
      ) {
        modalApi.error({
          title: t('journals.submission.engine_unavailable_title'),

          content: (
            <div>
              <p>{t('journals.submission.engine_unavailable_intro')}</p>

              <p>{t('journals.submission.engine_unavailable_retry')}</p>

              <ul>
                <li>{t('journals.submission.engine_retry_restart')}</li>

                <li>{t('journals.submission.engine_retry_upgrade')}</li>

                <li>{t('journals.submission.engine_retry_reinstall')}</li>
              </ul>

              <p style={{ marginTop: 12, whiteSpace: 'pre-wrap' }}>{text}</p>

              {detail && detail !== text && (
                <pre style={{ marginTop: 12, whiteSpace: 'pre-wrap', overflowX: 'auto' }}>{detail}</pre>
              )}
            </div>
          )
        })

        return
      }

      messageApi.error(text || t('journals.submission.start_failed'))
    },

    [messageApi, modalApi, t]
  )

  const handleStartOrContinue = useCallback(
    async (options?: { skipPreflight?: boolean }) => {
      if (!session) {
        return
      }

      const shouldPrepareEngine = !hasActiveSubmissionRuntime(session.id)

      startupStopRequestedRef.current = null

      try {
        if (!options?.skipPreflight) {
          const result = await prepareAndMaybeAskSubmissionStart(session.id)

          if (result.needsUserInput) {
            return
          }
        }

        if (shouldPrepareEngine) {
          const preparingText = t('journals.submission.preparing_engine_detail')

          setEnginePreparingText(preparingText)

          await appendSubmissionConsoleMessage(
            session.id,

            createSubmissionConsoleMessage('system', ENGINE_PREPARING_TITLE, preparingText, {
              phase: session.phase
            })
          )
        }

        await startSubmissionAutomation(session.id)

        if (startupStopRequestedRef.current === session.id) {
          await stopDanglingSubmissionSessions(session.id)

          return
        }

        if (shouldPrepareEngine) {
          await appendSubmissionConsoleMessage(
            session.id,

            createSubmissionConsoleMessage(
              'success',

              '投稿引擎已就绪',

              '投稿引擎准备完成，AI 即将开始搜索官网并接管投稿流程。',

              {
                phase: session.phase
              }
            )
          )
        }
      } catch (error) {
        if (shouldPrepareEngine) {
          const errorText = normalizeSubmissionErrorMessage(error)

          const errorDetail = buildSubmissionErrorDetail(error)

          await appendSubmissionConsoleMessage(
            session.id,

            createSubmissionConsoleMessage('error', '\u6295\u7a3f\u5f15\u64ce\u51c6\u5907\u5931\u8d25', errorText, {
              phase: session.phase,

              detail: errorDetail
            })
          )
        }

        showStartError(error)
      } finally {
        setEnginePreparingText(null)
      }
    },

    [session, showStartError, stopDanglingSubmissionSessions, t]
  )

  const handlePause = useCallback(async () => {
    if (!session) {
      return
    }

    try {
      await requestPauseSubmissionAutomation(session.id)
    } catch (error) {
      messageApi.error(normalizeSubmissionErrorMessage(error) || t('journals.submission.pause_failed'))
    }
  }, [messageApi, session, t])

  const handleStop = useCallback(async () => {
    const targetId = session?.id || sessionId

    if (!targetId) {
      return
    }

    startupStopRequestedRef.current = targetId

    setEnginePreparingText(null)

    try {
      const stoppedCount = await stopDanglingSubmissionSessions(targetId)

      if (stoppedCount > 1) {
        messageApi.success(t('journals.submission.stopped_multiple', { count: stoppedCount }))

        return
      }

      if (stoppedCount === 1) {
        messageApi.success(t('journals.submission.stopped_current'))

        return
      }

      messageApi.info(t('journals.submission.no_stoppable'))
    } catch (error) {
      messageApi.error(normalizeSubmissionErrorMessage(error) || t('journals.submission.stop_failed'))
    }
  }, [messageApi, session?.id, sessionId, stopDanglingSubmissionSessions, t])

  const handleAskSubmit = useCallback(
    async (values: Record<string, any>) => {
      if (!sessionId) {
        return
      }

      setSubmittingAsk(true)

      try {
        await resolvePendingSubmissionAction(sessionId, { action: 'submit_ask', values })

        messageApi.success(t('journals.submission.preflight_confirmed'))

        await handleStartOrContinue({ skipPreflight: true })
      } catch (error) {
        messageApi.error(normalizeSubmissionErrorMessage(error) || t('journals.submission.save_confirm_failed'))
      } finally {
        setSubmittingAsk(false)
      }
    },

    [handleStartOrContinue, messageApi, sessionId, t]
  )

  const handleAskIgnore = useCallback(async () => {
    if (!sessionId) {
      return
    }

    setSubmittingAsk(true)

    try {
      await resolvePendingSubmissionAction(sessionId, { action: 'ignore_ask' })

      if (!hasActiveSubmissionRuntime(sessionId)) {
        messageApi.success(t('journals.submission.ignored_start_direct'))

        await handleStartOrContinue({ skipPreflight: true })
      } else {
        messageApi.success(t('journals.submission.ignored_continue'))
      }
    } catch (error) {
      messageApi.error(normalizeSubmissionErrorMessage(error) || t('journals.submission.ignore_failed'))
    } finally {
      setSubmittingAsk(false)
    }
  }, [handleStartOrContinue, messageApi, sessionId, t])

  const handleWaitConfirm = useCallback(async () => {
    if (!sessionId) {
      return
    }

    try {
      await resolvePendingSubmissionAction(sessionId, { action: 'confirm_wait' })
    } catch (error) {
      messageApi.error(normalizeSubmissionErrorMessage(error) || t('journals.submission.record_manual_failed'))
    }
  }, [messageApi, sessionId, t])

  const handleResumeAfterWait = useCallback(async () => {
    if (!sessionId) {
      return
    }

    try {
      await resolvePendingSubmissionAction(sessionId, { action: 'resume_after_wait' })

      if (!hasActiveSubmissionRuntime(sessionId)) {
        await handleStartOrContinue({ skipPreflight: true })
      }
    } catch (error) {
      showStartError(error)
    }
  }, [handleStartOrContinue, sessionId, showStartError])

  const syncSelectedElementContext = useCallback(
    async (options?: { silent?: boolean }) => {
      try {
        const nextContext = await submissionWebviewRef.current?.captureSelectionContext()

        if (nextContext) {
          setSelectedElementContext(nextContext)

          return nextContext
        }
      } catch (error) {
        logger.debug('Failed to sync selected submission element', { error: String(error) })
      }

      if (!options?.silent) {
        messageApi.warning(t('journals.submission.select_element_first'))
      }

      return null
    },

    [messageApi, t]
  )

  const handleSidebarTabChange = useCallback(
    async (key: string) => {
      const nextKey = key as SubmissionSidebarTabKey

      setSidebarTabKey(nextKey)

      if (nextKey !== 'assist') {
        return
      }

      if (session && runtimeActive && session.status === 'running') {
        try {
          await requestPauseSubmissionAutomation(session.id)

          messageApi.info(t('journals.submission.switched_assist'))
        } catch (error) {
          messageApi.error(normalizeSubmissionErrorMessage(error) || t('journals.submission.switch_assist_failed'))
        }
      }

      await syncSelectedElementContext({ silent: true })
    },

    [messageApi, runtimeActive, session, syncSelectedElementContext, t]
  )

  if (session === undefined) {
    return (
      <>
        {messageContextHolder}

        {modalContextHolder}

        <Navbar>
          <NavbarCenter>
            <Button icon={<ArrowLeft size={16} />} onClick={handleBack}>
              {t('journals.submission.back_to_search')}
            </Button>
          </NavbarCenter>
        </Navbar>

        <Container>
          <Card>
            <Empty description={t('journals.submission.loading_session')} />
          </Card>
        </Container>
      </>
    )
  }

  if (!session) {
    return (
      <>
        {messageContextHolder}

        {modalContextHolder}

        <Navbar>
          <NavbarCenter>
            <Button icon={<ArrowLeft size={16} />} onClick={handleBack}>
              {t('journals.submission.back_to_search')}
            </Button>
          </NavbarCenter>
        </Navbar>

        <Container>
          <Card>
            <Empty description={t('journals.submission.session_not_found')} />
          </Card>
        </Container>
      </>
    )
  }

  return (
    <PageScope>
      {messageContextHolder}

      {modalContextHolder}

      <Navbar style={{ paddingTop: 8, paddingBottom: 8 }}>
        <SubmissionNavbarCenter>
          <NavLeft>
            <Button icon={<ArrowLeft size={16} />} onClick={handleBack}>
              {t('journals.submission.back_to_search')}
            </Button>

            <TitleBlock>
              <Title>{t('journals.submission.title_with_journal', { journal: session.journalName })}</Title>

              <SubTitle>{`${project?.name || t('journals.submission.current_project')} · ${JOURNAL_SUBMISSION_STATUS_LABELS[session.status]} · ${JOURNAL_SUBMISSION_PHASE_LABELS[session.phase]}${waitAction ? ` · ${t('journals.submission.waiting_manual')}` : ''}`}</SubTitle>
            </TitleBlock>
          </NavLeft>
        </SubmissionNavbarCenter>
      </Navbar>

      <Container>
        <WorkspaceGrid $sidebarCollapsed={sidebarCollapsed}>
          <BrowserPanel $sidebarCollapsed={sidebarCollapsed}>
            <BrowserTopBar>
              <BrowserTopLeft>
                <PanelTitle>{t('journals.submission.browser_title')}</PanelTitle>

                <BrowserStateGroup>
                  <Tag color={getStatusColor(session.status)}>{JOURNAL_SUBMISSION_STATUS_LABELS[session.status]}</Tag>

                  <Tag color="blue">{JOURNAL_SUBMISSION_PHASE_LABELS[session.phase]}</Tag>

                  {isPreparingEngine && (
                    <Tag color="processing" data-testid="submission-engine-preparing-badge">
                      {t('journals.submission.preparing_engine')}
                    </Tag>
                  )}

                  {runtimeState?.paused && <Tag color="gold">{t('journals.submission.paused')}</Tag>}

                  {waitAction && <Tag color="orange">{t('journals.submission.manual_takeover')}</Tag>}
                </BrowserStateGroup>
              </BrowserTopLeft>

              <ToolbarActions data-testid="submission-toolbar-actions">
                <Button
                  type="primary"
                  icon={<Play size={16} />}
                  data-testid="submission-start-btn"
                  aria-label={t('journals.submission.start_continue')}
                  onClick={() => void handleStartOrContinue()}
                  disabled={!canStart}>
                  {t('journals.submission.start_continue')}
                </Button>

                {showResumeFloatingButton && (
                  <Button
                    type="primary"
                    ghost
                    icon={<Play size={16} />}
                    data-testid="submission-resume-floating-btn"
                    aria-label={waitAction?.floatingButtonText || t('journals.submission.ai_continue')}
                    onClick={() => void handleResumeAfterWait()}>
                    {waitAction?.floatingButtonText || t('journals.submission.ai_continue')}
                  </Button>
                )}

                <Button
                  icon={<Pause size={16} />}
                  data-testid="submission-pause-btn"
                  aria-label={t('journals.submission.pause')}
                  onClick={() => void handlePause()}
                  disabled={!canPause}>
                  {t('journals.submission.pause')}
                </Button>

                <Button
                  danger
                  icon={<Stop size={16} />}
                  data-testid="submission-stop-btn"
                  aria-label={t('journals.submission.stop_submission')}
                  onClick={() => void handleStop()}
                  disabled={!canStop}>
                  {t('journals.submission.stop_submission')}
                </Button>
              </ToolbarActions>
            </BrowserTopBar>

            <BrowserAddressBar>
              <BrowserNavGroup>
                <Button
                  icon={<CaretLeft size={16} />}
                  data-testid="submission-browser-back-btn"
                  aria-label={t('journals.submission.nav_back')}
                  onClick={() => {
                    setAddressEditing(false)
                    submissionWebviewRef.current?.goBack()
                  }}
                  disabled={!browserState.canGoBack}>
                  {t('journals.submission.nav_back')}
                </Button>
                <Button
                  icon={<CaretRight size={16} />}
                  data-testid="submission-browser-forward-btn"
                  aria-label={t('journals.submission.nav_forward')}
                  onClick={() => {
                    setAddressEditing(false)
                    submissionWebviewRef.current?.goForward()
                  }}
                  disabled={!browserState.canGoForward}>
                  {t('journals.submission.nav_forward')}
                </Button>
                <Button
                  icon={<ArrowClockwise size={16} />}
                  data-testid="submission-browser-refresh-btn"
                  aria-label={t('journals.submission.nav_refresh')}
                  onClick={() => {
                    setAddressEditing(false)
                    submissionWebviewRef.current?.reload()
                  }}
                  disabled={browserState.isLoading}>
                  {t('journals.submission.nav_refresh')}
                </Button>
              </BrowserNavGroup>

              <BrowserAddressInput
                value={addressDraft}
                allowClear
                data-testid="submission-address-input"
                aria-label={t('journals.submission.address_aria')}
                placeholder={t('journals.submission.address_placeholder')}
                prefix={browserState.isLoading ? <Spin size="small" /> : <AddressDot />}
                suffix={
                  <AddressHint>
                    {browserState.isLoading
                      ? t('journals.submission.loading')
                      : t('journals.submission.enter_to_visit')}
                  </AddressHint>
                }
                onFocus={() => setAddressEditing(true)}
                onBlur={() => {
                  setAddressEditing(false)
                  setAddressDraft(getAddressBarValue(currentUrl))
                }}
                onChange={(event) => setAddressDraft(event.target.value)}
                onPressEnter={handleBrowserNavigateSubmit}
              />
            </BrowserAddressBar>

            {(isPreparingEngine || waitAction || runtimeState?.paused || session.status === 'failed') && (
              <StatusStrip>
                {isPreparingEngine && (
                  <Alert
                    showIcon
                    type="info"
                    message={t('journals.submission.preparing_engine')}
                    description={enginePreparingText || t('journals.submission.preparing_engine_runtime')}
                    data-testid="submission-engine-preparing-alert"
                  />
                )}

                {waitAction && (
                  <Alert
                    showIcon
                    type={waitAction.confirmedAt ? 'info' : 'warning'}
                    message={
                      waitAction.confirmedAt ? t('journals.submission.manual_done_click_resume') : waitAction.waitReason
                    }
                    description={waitAction.description}
                  />
                )}

                {runtimeState?.paused && (
                  <Alert showIcon type="info" message={t('journals.submission.ai_paused_hint')} />
                )}

                {session.status === 'failed' && latestFailureMessage?.text && (
                  <Alert
                    showIcon
                    type="error"
                    message={t('journals.submission.automation_failed')}
                    description={
                      <div style={{ whiteSpace: 'pre-wrap' }}>
                        {latestFailureMessage.text}

                        {latestFailureMessage.detail ? `\n\n${latestFailureMessage.detail}` : ''}
                      </div>
                    }
                  />
                )}
              </StatusStrip>
            )}

            <BrowserViewportCard>
              <SubmissionWebview
                ref={submissionWebviewRef}
                session={session}
                active={active}
                interactionLocked={webviewInteractionLocked}
                lockedReason={webviewLockedReason}
                onBrowserStateChange={setBrowserState}
              />
            </BrowserViewportCard>
          </BrowserPanel>

          {sidebarCollapsed ? (
            <SidebarCollapsedDock>
              <SidebarDockButton
                type="default"
                size="small"
                icon={<CaretLeft size={16} />}
                data-testid="submission-sidebar-expand-btn"
                aria-label={t('journals.submission.expand_ai_panel')}
                onClick={() => setSidebarCollapsed(false)}>
                {t('journals.submission.ai_output')}
              </SidebarDockButton>
            </SidebarCollapsedDock>
          ) : (
            <SidebarPanel data-testid="submission-ai-console" aria-label={t('journals.submission.ai_output_window')}>
              <SidebarTabs
                activeKey={sidebarTabKey}
                onChange={(key) => void handleSidebarTabChange(key)}
                data-testid="submission-sidebar-tabs"
                tabBarExtraContent={
                  <SidebarTabsExtra>
                    <SidebarPanelToggleBtn
                      type="text"
                      size="small"
                      icon={<CaretRight size={16} />}
                      data-testid="submission-sidebar-collapse-btn"
                      aria-label={t('journals.submission.collapse_ai_panel')}
                      onClick={() => setSidebarCollapsed(true)}
                    />
                  </SidebarTabsExtra>
                }
                items={[
                  {
                    key: 'console',

                    label: <span data-testid="submission-console-tab">{t('journals.submission.tab_console')}</span>,

                    children: (
                      <SidebarTabPane>
                        <SummaryStack>
                          <CustomCollapse
                            label={
                              <SummaryCollapseLabel>{t('journals.submission.current_action')}</SummaryCollapseLabel>
                            }
                            extra={
                              <SummaryCollapseExtra>
                                {activeAction.loading ? <Spin size="small" /> : <SummaryDot $active={false} />}
                                <span>
                                  {activeActionElapsed
                                    ? t('journals.submission.elapsed', { elapsed: activeActionElapsed })
                                    : activeAction.label}
                                </span>
                              </SummaryCollapseExtra>
                            }
                            defaultActiveKey={['1']}
                            style={SUBMISSION_CONSOLE_COLLAPSE_STYLE}
                            styles={SUBMISSION_CONSOLE_COLLAPSE_STYLES}>
                            <SummaryMetaRow>
                              {activeAction.loading ? <Spin size="small" /> : <SummaryDot $active={false} />}
                              <SummaryMetaText>
                                {activeAction.label}
                                {activeActionElapsed
                                  ? ` · ${t('journals.submission.elapsed', { elapsed: activeActionElapsed })}`
                                  : ''}
                              </SummaryMetaText>
                            </SummaryMetaRow>

                            <SummaryText>{activeAction.text}</SummaryText>
                          </CustomCollapse>

                          <CustomCollapse
                            label={<SummaryCollapseLabel>{t('journals.submission.latest_step')}</SummaryCollapseLabel>}
                            extra={
                              <SummaryCollapseExtra>
                                {latestStep ? t('journals.submission.has_update') : t('journals.submission.none')}
                              </SummaryCollapseExtra>
                            }
                            defaultActiveKey={[]}
                            style={SUBMISSION_CONSOLE_COLLAPSE_STYLE}
                            styles={SUBMISSION_CONSOLE_COLLAPSE_STYLES}>
                            <SummaryText>{latestStep?.text || t('journals.submission.none')}</SummaryText>
                          </CustomCollapse>

                          <CustomCollapse
                            label={
                              <SummaryCollapseLabel>
                                {t('journals.submission.current_wait_reason')}
                              </SummaryCollapseLabel>
                            }
                            extra={
                              <SummaryCollapseExtra>
                                {isPreparingEngine
                                  ? t('journals.submission.preparing')
                                  : pendingAction
                                    ? t('journals.submission.processing')
                                    : t('journals.submission.none')}
                              </SummaryCollapseExtra>
                            }
                            defaultActiveKey={[]}
                            style={SUBMISSION_CONSOLE_COLLAPSE_STYLE}
                            styles={SUBMISSION_CONSOLE_COLLAPSE_STYLES}>
                            <SummaryText>
                              {isPreparingEngine
                                ? t('journals.submission.preparing_runtime_hint')
                                : getWaitingText(pendingAction, messages, t)}
                            </SummaryText>
                          </CustomCollapse>

                          <CustomCollapse
                            label={<SummaryCollapseLabel>{t('journals.submission.tool_summary')}</SummaryCollapseLabel>}
                            extra={
                              <SummaryCollapseExtra>
                                {latestTool ? t('journals.submission.has_update') : t('journals.submission.none')}
                              </SummaryCollapseExtra>
                            }
                            defaultActiveKey={[]}
                            style={SUBMISSION_CONSOLE_COLLAPSE_STYLE}
                            styles={SUBMISSION_CONSOLE_COLLAPSE_STYLES}>
                            <SummaryText>
                              {latestTool ? `${latestTool.title}：${latestTool.text}` : t('journals.submission.none')}
                            </SummaryText>
                          </CustomCollapse>

                          <CustomCollapse
                            label={
                              <SummaryCollapseLabel>{t('journals.submission.execution_log')}</SummaryCollapseLabel>
                            }
                            extra={
                              <SummaryCollapseExtra>
                                {t('journals.submission.log_count', { count: messages.length })}
                              </SummaryCollapseExtra>
                            }
                            defaultActiveKey={[]}
                            style={SUBMISSION_CONSOLE_COLLAPSE_STYLE}
                            styles={SUBMISSION_CONSOLE_COLLAPSE_STYLES}>
                            <MessageList>
                              {messages.length ? (
                                [...messages]
                                  .reverse()
                                  .map((item) => <ConsoleMessageCard key={item.id} message={item} t={t} />)
                              ) : (
                                <Empty
                                  description={t('journals.submission.log_placeholder')}
                                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                                />
                              )}
                            </MessageList>
                          </CustomCollapse>
                        </SummaryStack>
                      </SidebarTabPane>
                    )
                  },

                  {
                    key: 'assist',

                    label: <span data-testid="submission-assist-tab">{t('journals.submission.tab_assist')}</span>,

                    children: (
                      <AssistTabPane data-testid="submission-assist-panel">
                        <Alert
                          type="info"
                          showIcon
                          message={t('journals.submission.assist_alert_title')}
                          description={t('journals.submission.assist_alert_desc')}
                        />

                        <ModuleChatPanel
                          projectId={session.projectId}
                          moduleType="journal_submission"
                          extraHeaderRight={
                            <Button
                              size="small"
                              data-testid="submission-assist-sync-btn"
                              aria-label={t('journals.submission.sync_selected_element')}
                              onClick={() => void syncSelectedElementContext()}>
                              {t('journals.submission.sync_current_element')}
                            </Button>
                          }
                          quickPhrases={[
                            {
                              label: t('journals.submission.phrase_explain_element'),
                              prompt: '请结合我当前点选的元素，解释它的作用、当前状态，以及我下一步应该怎么做。'
                            },

                            {
                              label: t('journals.submission.phrase_do_this_step'),
                              prompt: '请基于我当前点选的元素，直接操作投稿浏览器，帮助我完成当前步骤。'
                            },

                            {
                              label: t('journals.submission.phrase_check_form'),
                              prompt:
                                '请检查当前页面表单，指出哪些字段还没填、哪些信息可能有风险，并尽量直接帮我填写可自动填写的部分。'
                            },

                            {
                              label: t('journals.submission.phrase_next_step'),
                              prompt:
                                '请结合当前页面和我点选的元素，告诉我接下来最合理的投稿步骤；如果能代操作就直接操作。'
                            }
                          ]}
                          selectedContext={assistSelectedContextItems}
                          selectedContextTitle={t('journals.submission.current_selected_element')}
                        />
                      </AssistTabPane>
                    )
                  }
                ]}
              />
            </SidebarPanel>
          )}
        </WorkspaceGrid>
      </Container>

      <AskDialog
        action={askAction}
        open={active && Boolean(askAction)}
        loading={submittingAsk}
        projectId={session.projectId}
        preflight={preflight}
        currentAuthorId={artifacts.correspondingAuthor?.id}
        onSubmit={handleAskSubmit}
        onIgnore={handleAskIgnore}
        onStop={handleStop}
      />

      <WaitUserOperationDialog
        action={waitAction}
        open={active && showWaitDialog}
        onConfirm={handleWaitConfirm}
        onStop={handleStop}
      />
    </PageScope>
  )
}

function findLatestMessage(
  messages: JournalSubmissionConsoleMessage[],

  types: JournalSubmissionConsoleMessage['type'][]
): JournalSubmissionConsoleMessage | null {
  return [...messages].reverse().find((item) => types.includes(item.type)) || null
}

function getWaitingText(
  pendingAction: JournalSubmissionPendingAction | null,

  messages: JournalSubmissionConsoleMessage[],

  t: (key: string) => string
): string {
  if (pendingAction?.kind === 'wait_user_operation') {
    return pendingAction.waitReason
  }

  if (pendingAction?.kind === 'ask') {
    return pendingAction.title
  }

  return findLatestMessage(messages, ['waiting'])?.text || t('journals.submission.none')
}

function formatSubmissionElapsed(
  startedAt: string | null | undefined,
  now: number,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  if (!startedAt) {
    return ''
  }

  const startMs = new Date(startedAt).getTime()

  if (!Number.isFinite(startMs)) {
    return ''
  }

  const totalSeconds = Math.max(0, Math.floor((now - startMs) / 1000))

  const minutes = Math.floor(totalSeconds / 60)

  const seconds = totalSeconds % 60

  if (minutes <= 0) {
    return t('journals.submission.elapsed_seconds', { seconds })
  }

  return t('journals.submission.elapsed_minutes', { minutes, seconds })
}

function getStatusColor(status: JournalSubmissionSession['status']): string {
  switch (status) {
    case 'running':
      return 'processing'

    case 'paused':
      return 'gold'

    case 'waiting_user':
      return 'orange'

    case 'stopped':
      return 'default'

    case 'completed':
      return 'success'

    case 'failed':
      return 'error'

    default:
      return 'default'
  }
}

function formatDisplayUrl(url: string, t: (key: string) => string): string {
  if (!url || url === 'about:blank') {
    return t('journals.submission.waiting_navigate')
  }

  if (url.startsWith('data:text/html')) {
    return t('journals.submission.standby_page')
  }

  return url
}

function isInternalSubmissionBootstrapUrl(url: string): boolean {
  return !url || url === 'about:blank' || url.startsWith('data:text/html')
}

function getAddressBarValue(url: string): string {
  return isInternalSubmissionBootstrapUrl(url) ? '' : url
}

function normalizeBrowserTarget(input: string): string | null {
  const value = input.trim()

  if (!value) {
    return null
  }

  if (value.startsWith('data:text/html') || value === 'about:blank') {
    return value
  }

  if (/^[a-zA-Z][a-zA-Z\d+.-]*:\/\//.test(value)) {
    return value
  }

  if (/\s/.test(value) || !value.includes('.')) {
    return `https://cn.bing.com/search?q=${encodeURIComponent(value)}`
  }

  return `https://${value}`
}

interface SubmissionAutomationSnapshotElement {
  uid: string
  description: string
  label?: string
  tagName?: string
  role?: string
  type?: string
  href?: string
  value?: string
  disabled?: boolean
  focused?: boolean
}

interface SubmissionAutomationSnapshot {
  title?: string
  url: string
  elements: SubmissionAutomationSnapshotElement[]
}

function serializeForWebviewExecution(value: unknown): string {
  return JSON.stringify(value ?? null).replace(/[<>&]/g, (char) => {
    switch (char) {
      case '<':
        return '\\u003c'
      case '>':
        return '\\u003e'
      case '&':
        return '\\u0026'
      default:
        return char
    }
  })
}

function buildEmbeddedToolSuccess(text: string, structuredContent?: Record<string, any>) {
  return {
    content: [{ type: 'text' as const, text }],
    structuredContent
  }
}

function buildEmbeddedToolError(message: string, structuredContent?: Record<string, any>) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message }],
    structuredContent
  }
}

function formatEmbeddedSnapshot(snapshot: SubmissionAutomationSnapshot | null | undefined): string {
  if (!snapshot) {
    return '未获取到页面快照。'
  }

  const lines = [`页面标题：${snapshot.title || '（无标题）'}`, `页面地址：${snapshot.url || 'about:blank'}`]
  if (!snapshot.elements.length) {
    lines.push('（未发现可交互元素）')
    return lines.join('\n')
  }

  snapshot.elements.forEach((element) => {
    lines.push(`${element.uid}: ${element.description}`)
  })

  return lines.join('\n')
}

const SUBMISSION_AUTOMATION_BRIDGE_SCRIPT = `(() => {
  const key = '__easyideaSubmissionAutomation'
  const uidAttr = 'data-easyidea-submission-uid'
  if (window[key]) return true
  const normalizeText = (value, maxLength = 200) => String(value ?? '').replace(/\\s+/g, ' ').trim().slice(0, maxLength)
  const escapeAttrValue = (value) => (window.CSS && typeof window.CSS.escape === 'function' ? window.CSS.escape(String(value)) : String(value))
  const isVisible = (element) => {
    if (!(element instanceof Element)) return false
    const style = window.getComputedStyle(element)
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false
    const rect = element.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }
  const isDisabled = (element) => Boolean(element instanceof Element && 'disabled' in element && element.disabled)
  const getLabelText = (element) => {
    const texts = []
    if ('labels' in element && element.labels) texts.push(...Array.from(element.labels).map((label) => label.textContent || ''))
    if (element.id) texts.push(...Array.from(document.querySelectorAll('label[for="' + escapeAttrValue(element.id) + '"]')).map((label) => label.textContent || ''))
    const labelledBy = normalizeText(element.getAttribute('aria-labelledby') || '')
    if (labelledBy) texts.push(...labelledBy.split(/\\s+/).map((id) => document.getElementById(id)).filter(Boolean).map((node) => node.textContent || ''))
    return normalizeText(texts.join(' '), 200)
  }
  const getElementText = (element) => {
    if (element instanceof HTMLInputElement) return normalizeText(element.value || element.placeholder || element.getAttribute('aria-label') || '', 200)
    if (element instanceof HTMLTextAreaElement) return normalizeText(element.value || element.placeholder || '', 200)
    if (element instanceof HTMLSelectElement) {
      const option = element.selectedOptions && element.selectedOptions[0]
      return normalizeText((option && (option.textContent || option.label)) || element.value || '', 200)
    }
    if (element instanceof HTMLImageElement) return normalizeText(element.alt || element.title || '', 200)
    return normalizeText(element.innerText || element.textContent || '', 200)
  }
  const describeElement = (element) => {
    const tagName = normalizeText(element.tagName || '', 40).toLowerCase()
    const role = normalizeText(element.getAttribute('role') || '', 60)
    const type = element instanceof HTMLInputElement ? normalizeText(element.type || '', 40).toLowerCase() : ''
    const label = normalizeText(getLabelText(element) || element.getAttribute('aria-label') || element.getAttribute('placeholder') || element.getAttribute('title') || getElementText(element), 200)
    const href = element instanceof HTMLAnchorElement ? normalizeText(element.href || '', 240) : ''
    const value = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement ? normalizeText(element.value || '', 200) : ''
    const disabled = isDisabled(element)
    const focused = document.activeElement === element
    const descriptionParts = ['<' + tagName + '>']
    if (role && role !== tagName) descriptionParts.push('role=' + role)
    if (type && type !== 'text') descriptionParts.push('type=' + type)
    if (label) descriptionParts.push('"' + label + '"')
    if (href) descriptionParts.push('href=' + href)
    else if (value && value !== label) descriptionParts.push('value=' + value)
    if (disabled) descriptionParts.push('[disabled]')
    if (focused) descriptionParts.push('[focused]')
    return { tagName, role: role || undefined, type: type || undefined, label: label || undefined, href: href || undefined, value: value || undefined, disabled, focused, description: descriptionParts.join(' ') }
  }
  const focusElement = (element) => {
    if (!(element instanceof Element)) return
    if (typeof element.scrollIntoView === 'function') element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'auto' })
    if (typeof element.focus === 'function') {
      try { element.focus({ preventScroll: true }) } catch { element.focus() }
    }
  }
  const getElementByUid = (uid) => {
    const selector = '[' + uidAttr + '="' + escapeAttrValue(uid) + '"]'
    const node = document.querySelector(selector)
    return node instanceof Element ? node : null
  }
  const requireElementByUid = (uid) => {
    const element = getElementByUid(uid)
    if (!element) throw new Error('Element uid not found: ' + uid + '. Please run take_snapshot again.')
    if (!isVisible(element)) throw new Error('Element uid is no longer visible: ' + uid + '. Please run take_snapshot again.')
    return element
  }
  const buildSnapshot = (options = {}) => {
    const selectors = ['a[href]','button','input:not([type="hidden"])','textarea','select','[role="button"]','[role="link"]','[contenteditable="true"]','[contenteditable=""]','[tabindex]:not([tabindex="-1"])']
    const maxElements = Number(options.maxElements) > 0 ? Number(options.maxElements) : 120
    document.querySelectorAll('[' + uidAttr + ']').forEach((node) => node.removeAttribute(uidAttr))
    const nodes = Array.from(document.querySelectorAll(selectors.join(','))).filter((node, index, array) => node instanceof Element && isVisible(node) && array.indexOf(node) === index)
    const elements = []
    let counter = 1
    for (const node of nodes) {
      if (!(node instanceof Element)) continue
      const uid = 'e' + counter
      counter += 1
      node.setAttribute(uidAttr, uid)
      elements.push({ uid, ...describeElement(node) })
      if (elements.length >= maxElements) break
    }
    return { title: normalizeText(document.title || '', 200), url: window.location.href, elements }
  }
  const setElementValue = (element, nextValue) => {
    if (element instanceof HTMLInputElement) {
      const inputType = normalizeText(element.type || '', 40).toLowerCase()
      if (inputType === 'file') throw new Error('File inputs require manual takeover.')
      if (inputType === 'checkbox' || inputType === 'radio') {
        const shouldCheck = ['true','1','yes','on'].includes(String(nextValue).toLowerCase())
        if (element.checked !== shouldCheck) element.click()
        return
      }
      focusElement(element)
      element.value = String(nextValue)
      element.dispatchEvent(new Event('input', { bubbles: true }))
      element.dispatchEvent(new Event('change', { bubbles: true }))
      return
    }
    if (element instanceof HTMLTextAreaElement) {
      focusElement(element)
      element.value = String(nextValue)
      element.dispatchEvent(new Event('input', { bubbles: true }))
      element.dispatchEvent(new Event('change', { bubbles: true }))
      return
    }
    if (element instanceof HTMLSelectElement) {
      focusElement(element)
      const targetValue = String(nextValue)
      const option = Array.from(element.options).find((item) => item.value === targetValue || normalizeText(item.textContent || '', 200) === normalizeText(targetValue, 200))
      if (!option) throw new Error('No matching option found for value: ' + targetValue)
      element.value = option.value
      element.dispatchEvent(new Event('input', { bubbles: true }))
      element.dispatchEvent(new Event('change', { bubbles: true }))
      return
    }
    if (element instanceof HTMLElement && element.isContentEditable) {
      focusElement(element)
      element.textContent = String(nextValue)
      element.dispatchEvent(new InputEvent('input', { bubbles: true, data: String(nextValue), inputType: 'insertText' }))
      element.dispatchEvent(new Event('change', { bubbles: true }))
      return
    }
    throw new Error('The selected element does not support fill.')
  }
  const insertTextIntoActiveElement = (text) => {
    const activeElement = document.activeElement
    if (activeElement instanceof HTMLInputElement || activeElement instanceof HTMLTextAreaElement) {
      focusElement(activeElement)
      const start = activeElement.selectionStart ?? activeElement.value.length
      const end = activeElement.selectionEnd ?? activeElement.value.length
      activeElement.setRangeText(String(text), start, end, 'end')
      activeElement.dispatchEvent(new Event('input', { bubbles: true }))
      activeElement.dispatchEvent(new Event('change', { bubbles: true }))
      return describeElement(activeElement)
    }
    if (activeElement instanceof HTMLElement && activeElement.isContentEditable) {
      focusElement(activeElement)
      const selection = window.getSelection()
      if (selection && selection.rangeCount > 0) {
        selection.deleteFromDocument()
        selection.getRangeAt(0).insertNode(document.createTextNode(String(text)))
        selection.collapseToEnd()
      } else {
        activeElement.append(document.createTextNode(String(text)))
      }
      activeElement.dispatchEvent(new InputEvent('input', { bubbles: true, data: String(text), inputType: 'insertText' }))
      return describeElement(activeElement)
    }
    throw new Error('No editable focused element found for type_text.')
  }
  const getFocusableElements = () => Array.from(document.querySelectorAll('a[href], button, input:not([type="hidden"]), select, textarea, [contenteditable="true"], [tabindex]:not([tabindex="-1"])')).filter((node) => node instanceof HTMLElement && isVisible(node) && !isDisabled(node))
  const parseKeyCombo = (source) => {
    const parts = String(source || '').split('+').map((part) => part.trim()).filter(Boolean)
    const modifiers = { ctrlKey: false, shiftKey: false, altKey: false, metaKey: false }
    let key = parts.pop() || ''
    for (const part of parts) {
      switch (part.toLowerCase()) {
        case 'ctrl': case 'control': modifiers.ctrlKey = true; break
        case 'shift': modifiers.shiftKey = true; break
        case 'alt': modifiers.altKey = true; break
        case 'cmd': case 'command': case 'meta': modifiers.metaKey = true; break
        default: key = part; break
      }
    }
    const map = { esc: 'Escape', return: 'Enter', del: 'Delete', space: ' ' }
    return { key: map[String(key).toLowerCase()] || key || 'Enter', modifiers }
  }
  const selectAllText = (element) => {
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) { element.setSelectionRange(0, element.value.length); return }
    if (element instanceof HTMLElement && element.isContentEditable) {
      const range = document.createRange(); range.selectNodeContents(element)
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range)
    }
  }
  const dispatchKey = (target, type, key, modifiers) => target.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true, composed: true, ctrlKey: Boolean(modifiers.ctrlKey), shiftKey: Boolean(modifiers.shiftKey), altKey: Boolean(modifiers.altKey), metaKey: Boolean(modifiers.metaKey) }))
  const pressKeyInternal = (keySource) => {
    const { key, modifiers } = parseKeyCombo(keySource)
    const activeElement = document.activeElement instanceof HTMLElement ? document.activeElement : document.body
    dispatchKey(activeElement, 'keydown', key, modifiers)
    dispatchKey(activeElement, 'keypress', key, modifiers)
    if ((modifiers.ctrlKey || modifiers.metaKey) && String(key).toLowerCase() === 'a') selectAllText(activeElement)
    else if (key === 'Tab') {
      const focusableElements = getFocusableElements()
      if (focusableElements.length) {
        const currentIndex = focusableElements.indexOf(activeElement)
        const nextIndex = currentIndex >= 0 ? (currentIndex + (modifiers.shiftKey ? -1 : 1) + focusableElements.length) % focusableElements.length : 0
        focusElement(focusableElements[nextIndex])
      }
    } else if (key === 'Enter' && activeElement instanceof HTMLInputElement && activeElement.form) {
      if (typeof activeElement.form.requestSubmit === 'function') activeElement.form.requestSubmit()
      else activeElement.form.submit()
    }
    dispatchKey(activeElement, 'keyup', key, modifiers)
    return describeElement(activeElement)
  }
  const serializeValue = (value) => {
    if (value instanceof Element) return describeElement(value)
    if (Array.isArray(value)) return value.slice(0, 50).map((item) => serializeValue(item))
    if (value && typeof value === 'object') {
      try { return JSON.parse(JSON.stringify(value)) } catch { return String(value) }
    }
    return value ?? null
  }
  window[key] = {
    getPageInfo() { return { title: normalizeText(document.title || '', 200), url: window.location.href } },
    takeSnapshot(options = {}) { return buildSnapshot(options) },
    clickByUid(payload = {}) {
      const uid = String(payload.uid || '')
      const element = requireElementByUid(uid)
      const description = describeElement(element)
      focusElement(element)
      window.setTimeout(() => {
        if (element instanceof HTMLElement) {
          element.click()
          if (payload.dblClick) { element.click(); element.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, composed: true, view: window })) }
        } else {
          ;['mousedown','mouseup','click'].forEach((type) => element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, view: window })))
          if (payload.dblClick) element.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, composed: true, view: window }))
        }
      }, 0)
      return { uid, ...description }
    },
    hoverByUid(payload = {}) {
      const uid = String(payload.uid || '')
      const element = requireElementByUid(uid)
      focusElement(element)
      ;['mouseover','mouseenter','mousemove'].forEach((type) => element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, view: window })))
      return { uid, ...describeElement(element) }
    },
    fillByUid(payload = {}) {
      const uid = String(payload.uid || '')
      const element = requireElementByUid(uid)
      setElementValue(element, payload.value ?? '')
      return { uid, value: String(payload.value ?? ''), ...describeElement(element) }
    },
    typeText(payload = {}) {
      const description = insertTextIntoActiveElement(String(payload.text ?? ''))
      return { text: String(payload.text ?? ''), ...description }
    },
    pressKey(payload = {}) {
      const keyText = String(payload.key || '')
      const activeElement = document.activeElement instanceof Element ? document.activeElement : document.body
      const description = describeElement(activeElement)
      window.setTimeout(() => {
        pressKeyInternal(keyText)
      }, 0)
      return { key: keyText, ...description }
    },
    async evaluateFunction(payload = {}) {
      const functionSource = String(payload.functionSource || '')
      if (!functionSource) throw new Error('Missing function source for evaluate_script.')
      const fn = (0, eval)('(' + functionSource + ')')
      const rawArgs = Array.isArray(payload.args) ? payload.args : []
      const resolvedArgs = rawArgs.map((item) => (typeof item === 'string' && getElementByUid(item) ? getElementByUid(item) : item))
      return serializeValue(await fn(...resolvedArgs))
    },
    async waitForText(payload = {}) {
      const targets = Array.isArray(payload.text) ? payload.text.map((item) => normalizeText(item, 200)).filter(Boolean) : []
      if (!targets.length) throw new Error('wait_for requires at least one target text.')
      const timeout = Number(payload.timeout) > 0 ? Number(payload.timeout) : 15000
      const deadline = Date.now() + timeout
      while (Date.now() < deadline) {
        const pageText = normalizeText(document.body?.innerText || document.body?.textContent || '', 50000).toLowerCase()
        const matchedText = targets.find((item) => pageText.includes(item.toLowerCase()))
        if (matchedText) return { matchedText, title: normalizeText(document.title || '', 200), url: window.location.href }
        await new Promise((resolve) => window.setTimeout(resolve, 200))
      }
      throw new Error('Timed out waiting for text: ' + targets.join(', '))
    }
  }
  return true
})()`

const SubmissionWebview = ({
  ref,
  session,
  active = true,
  interactionLocked = false,
  lockedReason,
  onBrowserStateChange
}: {
  session: JournalSubmissionSession

  active?: boolean

  interactionLocked?: boolean

  lockedReason?: string | null

  onBrowserStateChange?: (state: SubmissionBrowserState) => void
} & { ref?: React.RefObject<SubmissionWebviewHandle | null> }) => {
  const { t } = useTranslation()

  const webviewRef = useRef<WebviewTag | null>(null)

  const webviewReadyRef = useRef(false)

  const artifacts = useMemo(() => getSubmissionArtifacts(session), [session])

  const initialUrl = session.currentUrl || artifacts.bootstrapUrl || 'about:blank'

  const initialUrlRef = useRef(initialUrl)

  initialUrlRef.current = initialUrl

  const [hostThemeMode, setHostThemeMode] = useState<'light' | 'dark'>(() =>
    document.body.getAttribute('theme-mode') === 'dark' ? 'dark' : 'light'
  )

  const persistUrl = useCallback(
    async (url: string) => {
      try {
        await updateSubmissionSession(session.id, { currentUrl: url })
      } catch (error) {
        logger.warn('Failed to persist submission webview url', error as Error)
      }
    },

    [session.id]
  )

  const flushSessionStorage = useCallback(async () => {
    try {
      await window.api.journalSubmission.flushSessionStorage({
        projectId: session.projectId,

        sessionId: session.id
      })
    } catch (error) {
      logger.debug('Failed to flush submission session storage', { error: String(error) })
    }
  }, [session.id, session.projectId])

  const getBrowserStateSnapshot = useCallback((overrides?: Partial<SubmissionBrowserState>): SubmissionBrowserState => {
    const webview = webviewRef.current

    const currentUrl =
      overrides?.currentUrl ||
      (webview && webviewReadyRef.current ? webview.getURL?.() || initialUrlRef.current : initialUrlRef.current)

    return {
      currentUrl,

      canGoBack: overrides?.canGoBack ?? Boolean(webview && webviewReadyRef.current && webview.canGoBack()),

      canGoForward: overrides?.canGoForward ?? Boolean(webview && webviewReadyRef.current && webview.canGoForward()),

      isLoading: overrides?.isLoading ?? Boolean(webview && webview.isLoading?.())
    }
  }, [])

  const emitBrowserState = useCallback(
    (overrides?: Partial<SubmissionBrowserState>) => {
      onBrowserStateChange?.(getBrowserStateSnapshot(overrides))
    },
    [getBrowserStateSnapshot, onBrowserStateChange]
  )

  const syncEmbeddedTheme = useCallback(
    async (targetWebview?: WebviewTag | null, targetUrl?: string) => {
      const webview = targetWebview || webviewRef.current
      const currentUrl =
        targetUrl ||
        (webview && webviewReadyRef.current ? webview.getURL?.() || initialUrlRef.current : initialUrlRef.current)

      if (!webview || !isInternalSubmissionBootstrapUrl(currentUrl)) {
        return
      }

      try {
        const themeValue = serializeForWebviewExecution(hostThemeMode)
        await webview.executeJavaScript(
          `(() => {
            document.documentElement.setAttribute('data-host-theme', ${themeValue})
            document.body?.setAttribute('data-host-theme', ${themeValue})
            return true
          })()`,
          true
        )
      } catch (error) {
        logger.debug('Failed to sync submission bootstrap theme', { error: String(error) })
      }
    },
    [hostThemeMode]
  )

  const sleep = useCallback((ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms)), [])

  const waitForWebviewReady = useCallback(
    async (timeoutMs: number = 15000): Promise<WebviewTag> => {
      const startedAt = Date.now()

      while (Date.now() - startedAt < timeoutMs) {
        const webview = webviewRef.current
        if (webview && webviewReadyRef.current) {
          return webview
        }

        await sleep(80)
      }

      throw new Error('投稿浏览器尚未完成加载，请稍后重试。')
    },
    [sleep]
  )

  const waitForBrowserSettled = useCallback(
    async (timeoutMs: number = 15000): Promise<WebviewTag> => {
      const webview = await waitForWebviewReady(timeoutMs)
      const startedAt = Date.now()

      while (Date.now() - startedAt < timeoutMs) {
        if (!webview.isLoading?.()) {
          await sleep(150)
          if (!webview.isLoading?.()) {
            return webview
          }
        }

        await sleep(100)
      }

      return webview
    },
    [sleep, waitForWebviewReady]
  )

  const executeInWebview = useCallback(
    async (script: string) => {
      const webview = await waitForWebviewReady()
      return await webview.executeJavaScript(script, true)
    },
    [waitForWebviewReady]
  )

  const ensureAutomationBridge = useCallback(async () => {
    await executeInWebview(SUBMISSION_AUTOMATION_BRIDGE_SCRIPT)
  }, [executeInWebview])

  const callAutomationBridge = useCallback(
    async (methodName: string, payload: Record<string, any> = {}) => {
      await ensureAutomationBridge()
      return await executeInWebview(
        `(() => window.__easyideaSubmissionAutomation.${methodName}(${serializeForWebviewExecution(payload)}))()`
      )
    },
    [ensureAutomationBridge, executeInWebview]
  )

  const takeAutomationSnapshot = useCallback(
    async (options: Record<string, any> = {}): Promise<SubmissionAutomationSnapshot> => {
      await waitForBrowserSettled()
      return (await callAutomationBridge('takeSnapshot', options)) as SubmissionAutomationSnapshot
    },
    [callAutomationBridge, waitForBrowserSettled]
  )

  const getPageInfo = useCallback(async () => {
    const webview = webviewRef.current
    const currentUrl =
      webview && webviewReadyRef.current
        ? webview.getURL?.() || initialUrlRef.current
        : webview?.getAttribute('src') || initialUrlRef.current

    if (!webview || !webviewReadyRef.current) {
      return {
        title: currentUrl.startsWith('data:text/html') ? `EasyIdea Submit ${session.id}` : '',
        url: currentUrl
      }
    }

    try {
      const payload = (await callAutomationBridge('getPageInfo')) as { title?: string; url?: string }
      return {
        title: String(
          payload?.title || (currentUrl.startsWith('data:text/html') ? `EasyIdea Submit ${session.id}` : '')
        ),
        url: String(payload?.url || currentUrl)
      }
    } catch (error) {
      logger.debug('Failed to read submission page info from embedded browser bridge', { error: String(error) })
      return {
        title: currentUrl.startsWith('data:text/html') ? `EasyIdea Submit ${session.id}` : '',
        url: currentUrl
      }
    }
  }, [callAutomationBridge, session.id])

  const captureSelectionContext = useCallback(async (): Promise<SubmissionSelectedElementContext | null> => {
    const webview = webviewRef.current

    if (!webview || !webviewReadyRef.current) {
      return null
    }

    try {
      const payload = (await webview.executeJavaScript(
        `(() => window.__easyideaSubmissionSelection || null)()`,

        true
      )) as {
        id?: string

        label?: string

        prompt?: string
      } | null

      if (!payload?.prompt || !payload?.label) {
        return null
      }

      return {
        id: payload.id || `submission-element-${session.id}`,

        label: payload.label,

        prompt: payload.prompt
      }
    } catch (error) {
      logger.debug('Failed to capture submission webview selection context', { error: String(error) })

      return null
    }
  }, [session.id])

  const goBack = useCallback(() => {
    const webview = webviewRef.current

    if (webview && webviewReadyRef.current && webview.canGoBack()) {
      webview.goBack()
    }
  }, [])

  const goForward = useCallback(() => {
    const webview = webviewRef.current

    if (webview && webviewReadyRef.current && webview.canGoForward()) {
      webview.goForward()
    }
  }, [])

  const reload = useCallback(() => {
    const webview = webviewRef.current

    if (webview) {
      emitBrowserState({ isLoading: true })
      webview.reload()
    }
  }, [emitBrowserState])

  const navigateBrowser = useCallback(
    (url: string) => {
      const webview = webviewRef.current
      const target = normalizeBrowserTarget(url)

      if (!webview || !target) {
        return
      }

      emitBrowserState({ currentUrl: target, isLoading: true })

      if (webviewReadyRef.current && typeof webview.loadURL === 'function') {
        void webview.loadURL(target).catch((error) => {
          logger.debug('Submission webview navigate failed', { error: String(error), target })
          emitBrowserState({ isLoading: false })
        })
        return
      }

      webview.src = target
    },
    [emitBrowserState]
  )

  const runAutomationTool = useCallback(
    async (toolName: string, args: Record<string, any> = {}) => {
      try {
        if (toolName === 'list_pages') {
          const pageInfo = await getPageInfo()
          return buildEmbeddedToolSuccess(`1: ${pageInfo.url} [selected]`, {
            pages: [{ id: 1, url: pageInfo.url, title: pageInfo.title, selected: true }]
          })
        }

        if (toolName === 'select_page') {
          const pageId = Number(args.pageId)
          if (!Number.isFinite(pageId) || pageId !== 1) {
            return buildEmbeddedToolError('内置投稿浏览器只有一个可用页面，pageId 必须为 1。')
          }

          return buildEmbeddedToolSuccess('已锁定当前内置投稿浏览器页面。', { pageId: 1, selected: true })
        }

        if (toolName === 'navigate_page') {
          const actionType = typeof args.type === 'string' ? args.type : 'url'
          const webview = await waitForWebviewReady()

          if (actionType === 'back') {
            if (!webview.canGoBack()) {
              return buildEmbeddedToolError('当前页面没有可返回的历史记录。')
            }
            emitBrowserState({ isLoading: true })
            webview.goBack()
          } else if (actionType === 'forward') {
            if (!webview.canGoForward()) {
              return buildEmbeddedToolError('当前页面没有可前进的历史记录。')
            }
            emitBrowserState({ isLoading: true })
            webview.goForward()
          } else if (actionType === 'reload') {
            emitBrowserState({ isLoading: true })
            webview.reload()
          } else {
            const target = normalizeBrowserTarget(String(args.url || ''))
            if (!target) {
              return buildEmbeddedToolError('navigate_page 缺少有效的 url 参数。')
            }

            emitBrowserState({ currentUrl: target, isLoading: true })
            await webview.loadURL(target)
          }

          await waitForBrowserSettled()
          const pageInfo = await getPageInfo()
          return buildEmbeddedToolSuccess(`页面导航完成：${pageInfo.url}`, {
            type: actionType,
            page: { id: 1, ...pageInfo, selected: true }
          })
        }

        if (toolName === 'take_snapshot') {
          const snapshot = await takeAutomationSnapshot({ verbose: Boolean(args.verbose) })
          return buildEmbeddedToolSuccess(formatEmbeddedSnapshot(snapshot), { snapshot })
        }

        if (toolName === 'click') {
          const uid = String(args.uid || '')
          if (!uid) {
            return buildEmbeddedToolError('click 缺少 uid 参数。')
          }

          await waitForBrowserSettled()
          const action = (await callAutomationBridge('clickByUid', {
            uid,
            dblClick: Boolean(args.dblClick)
          })) as Record<string, any>
          await sleep(180)
          await waitForBrowserSettled()

          if (args.includeSnapshot) {
            const snapshot = await takeAutomationSnapshot()
            return buildEmbeddedToolSuccess(`已点击元素 ${uid}。\n\n${formatEmbeddedSnapshot(snapshot)}`, {
              action,
              snapshot
            })
          }

          return buildEmbeddedToolSuccess(`已点击元素 ${uid}。`, { action })
        }

        if (toolName === 'hover') {
          const uid = String(args.uid || '')
          if (!uid) {
            return buildEmbeddedToolError('hover 缺少 uid 参数。')
          }

          await waitForBrowserSettled()
          const action = (await callAutomationBridge('hoverByUid', { uid })) as Record<string, any>
          if (args.includeSnapshot) {
            const snapshot = await takeAutomationSnapshot()
            return buildEmbeddedToolSuccess(`已悬停元素 ${uid}。\n\n${formatEmbeddedSnapshot(snapshot)}`, {
              action,
              snapshot
            })
          }

          return buildEmbeddedToolSuccess(`已悬停元素 ${uid}。`, { action })
        }

        if (toolName === 'fill') {
          const uid = String(args.uid || '')
          if (!uid) {
            return buildEmbeddedToolError('fill 缺少 uid 参数。')
          }

          await waitForBrowserSettled()
          const action = (await callAutomationBridge('fillByUid', {
            uid,
            value: String(args.value ?? '')
          })) as Record<string, any>

          if (args.includeSnapshot) {
            const snapshot = await takeAutomationSnapshot()
            return buildEmbeddedToolSuccess(`已填写元素 ${uid}。\n\n${formatEmbeddedSnapshot(snapshot)}`, {
              action,
              snapshot
            })
          }

          return buildEmbeddedToolSuccess(`已填写元素 ${uid}。`, { action })
        }

        if (toolName === 'type_text') {
          await waitForBrowserSettled()
          const action = (await callAutomationBridge('typeText', {
            text: String(args.text ?? '')
          })) as Record<string, any>

          if (args.submitKey) {
            await callAutomationBridge('pressKey', { key: String(args.submitKey) })
            await sleep(120)
            await waitForBrowserSettled()
          }

          return buildEmbeddedToolSuccess('已向当前聚焦输入框输入文本。', { action })
        }

        if (toolName === 'press_key') {
          await waitForBrowserSettled()
          const action = (await callAutomationBridge('pressKey', {
            key: String(args.key ?? '')
          })) as Record<string, any>
          await sleep(120)
          await waitForBrowserSettled()

          if (args.includeSnapshot) {
            const snapshot = await takeAutomationSnapshot()
            return buildEmbeddedToolSuccess(
              `已按下按键 ${String(args.key ?? '')}。\n\n${formatEmbeddedSnapshot(snapshot)}`,
              { action, snapshot }
            )
          }

          return buildEmbeddedToolSuccess(`已按下按键 ${String(args.key ?? '')}。`, { action })
        }

        if (toolName === 'evaluate_script') {
          await waitForBrowserSettled()
          const result = await callAutomationBridge('evaluateFunction', {
            functionSource: String(args.function ?? ''),
            args: Array.isArray(args.args) ? args.args : []
          })

          const text = typeof result === 'string' ? result : JSON.stringify(result, null, 2) || String(result)
          return buildEmbeddedToolSuccess(text, { result })
        }

        if (toolName === 'wait_for') {
          const payload = (await callAutomationBridge('waitForText', {
            text: Array.isArray(args.text) ? args.text : [args.text],
            timeout: Number(args.timeout) > 0 ? Number(args.timeout) : 15000
          })) as Record<string, any>

          return buildEmbeddedToolSuccess(`已等待到目标文本：${String(payload.matchedText || '')}`, payload)
        }

        if (toolName === 'upload_file') {
          return buildEmbeddedToolError('内置投稿浏览器暂不支持直接驱动原生文件选择器，请切换为人工接管后再上传文件。')
        }

        return buildEmbeddedToolError(`暂不支持的内置浏览器工具：${toolName}`)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error || '未知错误')
        logger.debug('Submission embedded browser tool failed', { toolName, error: message })
        return buildEmbeddedToolError(message)
      }
    },
    [
      callAutomationBridge,
      emitBrowserState,
      getPageInfo,
      sleep,
      takeAutomationSnapshot,
      waitForBrowserSettled,
      waitForWebviewReady
    ]
  )

  const webviewHandle = useMemo<SubmissionWebviewHandle>(
    () => ({
      captureSelectionContext,
      goBack,
      goForward,
      reload,
      navigate: navigateBrowser,
      runAutomationTool
    }),
    [captureSelectionContext, goBack, goForward, navigateBrowser, reload, runAutomationTool]
  )

  useImperativeHandle(ref, () => webviewHandle, [webviewHandle])

  useEffect(() => {
    registerSubmissionBrowserHandle(session.id, webviewHandle)

    return () => {
      registerSubmissionBrowserHandle(session.id, null)
    }
  }, [session.id, webviewHandle])

  useEffect(() => {
    markSubmissionBrowserReady(session.id, { ready: false, url: initialUrlRef.current })

    return () => {
      clearSubmissionBrowserReady(session.id)
    }
  }, [session.id])

  useEffect(() => {
    const updateThemeMode = () => {
      setHostThemeMode(document.body.getAttribute('theme-mode') === 'dark' ? 'dark' : 'light')
    }

    updateThemeMode()

    const observer = new MutationObserver(updateThemeMode)
    observer.observe(document.body, { attributes: true, attributeFilter: ['theme-mode'] })

    return () => {
      observer.disconnect()
    }
  }, [])

  useEffect(() => {
    if (!webviewReadyRef.current) {
      return
    }

    void syncEmbeddedTheme()
  }, [hostThemeMode, syncEmbeddedTheme])

  useEffect(() => {
    const webview = webviewRef.current

    if (!webview) {
      return
    }

    webview.style.display = 'inline-flex'
    webview.style.visibility = interactionLocked ? 'hidden' : 'visible'
    webview.style.pointerEvents = !active || interactionLocked ? 'none' : 'auto'
  }, [active, interactionLocked])

  useEffect(() => {
    const webview = webviewRef.current

    if (!webview) {
      return
    }

    const installSelectionCapture = async () => {
      try {
        await webview.executeJavaScript(
          `(() => {

            if (window.__easyideaSubmissionInspectorInstalled) {

              return window.__easyideaSubmissionSelection || null

            }

            const normalizeText = (value, maxLength = 220) => String(value || '').replace(/s+/g, ' ').trim().slice(0, maxLength)

            const buildSummary = (element) => {

              const target = element instanceof Element ? element : document.body

              const linkTarget = target.closest('a[href]')

              const selectionText = normalizeText(window.getSelection ? window.getSelection().toString() : '', 320)

              const text = selectionText || normalizeText(target.innerText || target.textContent || target.getAttribute?.('value') || '', 320)

              const role = normalizeText(target.getAttribute?.('role') || '')

              const ariaLabel = normalizeText(target.getAttribute?.('aria-label') || '')

              const placeholder = normalizeText(target.getAttribute?.('placeholder') || '')

              const name = normalizeText(target.getAttribute?.('name') || '')

              const title = normalizeText(target.getAttribute?.('title') || '')

              const href = normalizeText(target.getAttribute?.('href') || linkTarget?.getAttribute('href') || '')

              const tagName = normalizeText(target.tagName || 'body').toLowerCase()

              const descriptor = [ariaLabel, placeholder, name, title, text].find(Boolean) || document.title || location.href

              const label = [tagName, descriptor].filter(Boolean).join(' · ')

              const promptLines = [

                '当前页面标题：' + normalizeText(document.title || '未命名页面'),

                '当前页面 URL：' + location.href,

                '当前选中元素标签：' + tagName,

                role ? '当前选中元素 role：' + role : '',

                ariaLabel ? '当前选中元素 aria-label：' + ariaLabel : '',

                placeholder ? '当前选中元素 placeholder：' + placeholder : '',

                name ? '当前选中元素 name：' + name : '',

                title ? '当前选中元素 title：' + title : '',

                href ? '当前选中元素链接：' + href : '',

                text ? '当前选中元素文本：' + text : ''

              ].filter(Boolean)

              return {

                id: target.id || target.getAttribute?.('name') || tagName || 'submission-element',

                label,

                prompt: promptLines.join('\n')

              }

            }

            const updateSelection = (element) => {

              window.__easyideaSubmissionSelection = buildSummary(element)

            }

            document.addEventListener('click', (event) => updateSelection(event.target), true)

            document.addEventListener('focusin', (event) => updateSelection(event.target), true)

            document.addEventListener('selectionchange', () => updateSelection(document.activeElement || document.body), true)

            window.__easyideaSubmissionInspectorInstalled = true

            updateSelection(document.activeElement || document.body)

            return window.__easyideaSubmissionSelection

          })()`,

          true
        )
      } catch (error) {
        logger.debug('Failed to install submission selection capture script', { error: String(error) })
      }
    }

    const handleDomReady = () => {
      try {
        const webviewId = webview.getWebContentsId()

        webviewReadyRef.current = true

        if (webviewId) {
          void window.api.webview.setOpenLinkExternal(webviewId, false)
        }

        const current = webview.getURL?.() || initialUrl

        markSubmissionBrowserReady(session.id, { ready: true, url: current })

        if (current) {
          void persistUrl(current)
        }

        emitBrowserState({ currentUrl: current, isLoading: false })

        void syncEmbeddedTheme(webview, current)

        void ensureAutomationBridge().catch((error) => {
          logger.debug('Failed to install submission automation bridge', { error: String(error) })
        })

        void installSelectionCapture()

        void flushSessionStorage()
      } catch (error) {
        logger.debug('Submission webview dom-ready hook failed', { error: String(error) })
      }
    }

    const handleNavigate = (event: any) => {
      if (event?.url) {
        markSubmissionBrowserReady(session.id, { ready: true, url: String(event.url) })

        void persistUrl(String(event.url))

        emitBrowserState({ currentUrl: String(event.url) })
      }

      void flushSessionStorage()
    }

    const handleStartLoading = () => {
      emitBrowserState({ isLoading: true })
    }

    const handleStopLoading = () => {
      emitBrowserState({ isLoading: false })

      void flushSessionStorage()
    }

    webview.addEventListener('dom-ready', handleDomReady)

    webview.addEventListener('did-navigate', handleNavigate)

    webview.addEventListener('did-navigate-in-page', handleNavigate)

    webview.addEventListener('did-finish-load', handleDomReady)

    webview.addEventListener('did-start-loading', handleStartLoading)

    webview.addEventListener('did-stop-loading', handleStopLoading)

    const flushTimer = window.setInterval(() => {
      void flushSessionStorage()
    }, 5000)

    const currentSrc = webview.getAttribute('src') || ''

    if (currentSrc !== initialUrl) {
      webview.src = initialUrl
    }

    emitBrowserState({ currentUrl: initialUrl, isLoading: false })

    return () => {
      webviewReadyRef.current = false

      window.clearInterval(flushTimer)

      void flushSessionStorage()

      webview.removeEventListener('dom-ready', handleDomReady)

      webview.removeEventListener('did-navigate', handleNavigate)

      webview.removeEventListener('did-navigate-in-page', handleNavigate)

      webview.removeEventListener('did-finish-load', handleDomReady)

      webview.removeEventListener('did-start-loading', handleStartLoading)

      webview.removeEventListener('did-stop-loading', handleStopLoading)
    }
  }, [
    emitBrowserState,
    ensureAutomationBridge,
    flushSessionStorage,
    initialUrl,
    persistUrl,
    session.id,
    syncEmbeddedTheme
  ])

  return (
    <BrowserWrapper data-testid="submission-browser" aria-label={t('journals.submission.browser_title')}>
      <webview
        ref={webviewRef}
        src={initialUrl}
        partition={session.browserPartition}
        style={{
          width: '100%',

          height: '100%',

          display: 'inline-flex',

          flex: '1 1 auto',

          minHeight: 0,

          alignSelf: 'stretch',

          backgroundColor: 'var(--color-background)',

          visibility: interactionLocked ? 'hidden' : 'visible',

          pointerEvents: !active || interactionLocked ? 'none' : 'auto'
        }}
      />

      {interactionLocked && (
        <BrowserLockOverlay data-testid="submission-browser-lock-overlay">
          <BrowserLockTitle>{t('journals.submission.browser_locked_title')}</BrowserLockTitle>

          <BrowserLockText>{lockedReason || t('journals.submission.browser_locked_default')}</BrowserLockText>
        </BrowserLockOverlay>
      )}
    </BrowserWrapper>
  )
}

SubmissionWebview.displayName = 'SubmissionWebview'

const AskDialog: FC<{
  action: JournalSubmissionPendingAskAction | null

  open: boolean

  loading: boolean

  projectId: string

  preflight: JournalSubmissionPreflight | null

  currentAuthorId?: string

  onSubmit: (values: Record<string, any>) => Promise<void>

  onIgnore: () => Promise<void>

  onStop: () => Promise<void>
}> = ({ action, open, loading, projectId, preflight, currentAuthorId, onSubmit, onIgnore, onStop }) => {
  const { t } = useTranslation()

  const [form] = Form.useForm<Record<string, any>>()

  const authors = useLiveQuery(
    () => db.authors.where('projectId').equals(projectId).sortBy('orderIndex'),

    [projectId],

    []
  )

  useEffect(() => {
    if (!open || !action) {
      return
    }

    const nextValues: Record<string, any> = {
      selectedAuthorId: currentAuthorId
    }

    action.fields.forEach((field) => {
      nextValues[field.key] = field.type === 'checkbox' ? Boolean(field.value) : field.value
    })

    form.setFieldsValue(nextValues)
  }, [action, currentAuthorId, form, open])

  const handlePickFile = useCallback(
    async (field: JournalSubmissionAskField) => {
      const files = await window.api.file.select({
        properties: ['openFile'],

        filters: [{ name: 'Files', extensions: ['*'] }]
      })

      if (files?.length) {
        form.setFieldValue(field.key, files[0].path)
      }
    },

    [form]
  )

  const handleAuthorChange = useCallback(
    (authorId: string) => {
      const author = authors.find((item) => item.id === authorId)

      if (!author) {
        return
      }

      form.setFieldsValue({
        selectedAuthorId: author.id,

        name: author.name || '',

        email: author.email || '',

        affiliation: author.affiliation || '',

        country: author.country || ''
      })
    },

    [authors, form]
  )

  return (
    <Modal
      open={open}
      title={action?.title || t('journals.submission.confirm_info_title')}
      onCancel={() => void onIgnore()}
      confirmLoading={loading}
      maskClosable={false}
      closable={false}
      width="min(720px, calc(100vw - 24px))"
      forceRender
      destroyOnHidden
      style={{ top: 12, paddingBottom: 12 }}
      styles={{ body: { maxHeight: 'min(52vh, calc(100vh - 340px))', overflowY: 'auto' } }}
      footer={[
        <Button
          key="stop"
          danger
          data-testid="submission-ask-stop-btn"
          aria-label={t('journals.submission.stop_submission')}
          onClick={() => void onStop()}
          disabled={loading}>
          {t('journals.submission.stop_submission')}
        </Button>,

        <Button
          key="ignore"
          data-testid="submission-ask-ignore-btn"
          aria-label={action?.cancelText || t('journals.submission.ignore_continue')}
          onClick={() => void onIgnore()}
          disabled={loading}>
          {action?.cancelText || t('journals.submission.ignore_continue')}
        </Button>,

        <Button
          key="confirm"
          type="primary"
          loading={loading}
          data-testid="submission-ask-confirm-btn"
          aria-label={action?.confirmText || t('journals.submission.confirm_continue')}
          onClick={() => void form.submit()}>
          {action?.confirmText || t('journals.submission.confirm_continue')}
        </Button>
      ]}
      modalRender={(node) => <div data-testid="submission-ask-dialog">{node}</div>}>
      <Space direction="vertical" size={14} style={{ width: '100%' }}>
        {action?.description && <Alert type="info" showIcon message={action.description} />}

        {preflight && (
          <Card size="small">
            <SectionCaption>{t('journals.submission.preflight_summary')}</SectionCaption>

            <SummaryText>{preflight.summaryText}</SummaryText>

            {!!preflight.warnings.length && (
              <PreflightList>
                {preflight.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </PreflightList>
            )}
          </Card>
        )}

        <Card size="small">
          <SectionCaption>{t('journals.submission.select_corresponding')}</SectionCaption>

          <Form form={form} layout="vertical" onFinish={(values) => void onSubmit(values)}>
            <Form.Item name="selectedAuthorId" label={t('journals.submission.corresponding_author')}>
              <Select
                allowClear
                data-testid="submission-author-select"
                aria-label={t('journals.submission.corresponding_author')}
                placeholder={t('journals.submission.author_select_placeholder')}
                onChange={handleAuthorChange}
                options={authors.map((author) => ({
                  value: author.id,

                  label: `${author.name}${author.email ? ` · ${author.email}` : ''}`
                }))}
              />
            </Form.Item>

            {authors.length > 0 && (
              <AuthorHintRow>
                {authors.slice(0, 6).map((author) => (
                  <Tag key={author.id} color={author.isCorresponding ? 'blue' : author.isSelf ? 'purple' : 'default'}>
                    {author.name}

                    {author.isCorresponding
                      ? ` · ${t('journals.submission.corresponding_author')}`
                      : author.isSelf
                        ? ` · ${t('journals.submission.myself')}`
                        : ''}
                  </Tag>
                ))}
              </AuthorHintRow>
            )}

            {action?.fields.map((field) =>
              field.type === 'checkbox' ? (
                <Form.Item
                  key={field.key}
                  name={field.key}
                  valuePropName="checked"
                  rules={
                    field.required
                      ? [{ required: true, message: t('journals.submission.please_confirm', { label: field.label }) }]
                      : undefined
                  }>
                  <Checkbox>{field.label}</Checkbox>
                </Form.Item>
              ) : field.type === 'file' ? (
                <Form.Item key={field.key} label={field.label} required={field.required}>
                  <FileFieldRow>
                    <Form.Item
                      noStyle
                      name={field.key}
                      rules={
                        field.required
                          ? [{ required: true, message: t('journals.submission.please_fill', { label: field.label }) }]
                          : undefined
                      }>
                      <Input
                        placeholder={
                          field.placeholder || t('journals.submission.please_select_or_input', { label: field.label })
                        }
                      />
                    </Form.Item>

                    <Button onClick={() => void handlePickFile(field)}>{t('journals.submission.select_file')}</Button>
                  </FileFieldRow>
                </Form.Item>
              ) : (
                <Form.Item
                  key={field.key}
                  name={field.key}
                  label={field.label}
                  rules={
                    field.required
                      ? [{ required: true, message: t('journals.submission.please_fill', { label: field.label }) }]
                      : undefined
                  }>
                  {field.type === 'textarea' ? (
                    <Input.TextArea
                      rows={4}
                      placeholder={field.placeholder || t('journals.submission.please_input', { label: field.label })}
                    />
                  ) : (
                    <Input
                      type={field.type === 'email' ? 'email' : 'text'}
                      placeholder={field.placeholder || t('journals.submission.please_input', { label: field.label })}
                    />
                  )}
                </Form.Item>
              )
            )}
          </Form>
        </Card>

        {action?.fields.some((field) => field.helpText) && (
          <Card size="small">
            <SectionCaption>{t('journals.submission.additional_notes')}</SectionCaption>

            <PreflightList>
              {action.fields

                .filter((field) => field.helpText)

                .map((field) => (
                  <li key={`${field.key}-help`}>
                    <strong>{field.label}：</strong>

                    {field.helpText}
                  </li>
                ))}
            </PreflightList>
          </Card>
        )}
      </Space>
    </Modal>
  )
}

const WaitUserOperationDialog: FC<{
  action: JournalSubmissionPendingWaitAction | null

  open: boolean

  onConfirm: () => Promise<void>

  onStop: () => Promise<void>
}> = ({ action, open, onConfirm, onStop }) => {
  const { t } = useTranslation()

  return (
    <Modal
      open={open}
      title={action?.title || t('journals.submission.manual_takeover_needed')}
      maskClosable={false}
      closable={false}
      forceRender
      destroyOnHidden
      width="min(640px, calc(100vw - 24px))"
      style={{ top: 12, paddingBottom: 12 }}
      styles={{ body: { maxHeight: 'min(48vh, calc(100vh - 320px))', overflowY: 'auto' } }}
      footer={[
        <Button
          key="stop"
          danger
          data-testid="submission-wait-stop-btn"
          aria-label={t('journals.submission.stop_submission')}
          onClick={() => void onStop()}>
          {t('journals.submission.stop_submission')}
        </Button>,

        <Button
          key="confirm"
          type="primary"
          data-testid="submission-wait-confirm-btn"
          aria-label={action?.confirmText || t('journals.submission.i_have_done')}
          onClick={() => void onConfirm()}>
          {action?.confirmText || t('journals.submission.i_have_done')}
        </Button>
      ]}
      modalRender={(node) => <div data-testid="submission-wait-dialog">{node}</div>}>
      <Space direction="vertical" size={14} style={{ width: '100%' }}>
        <Alert
          type="warning"
          showIcon
          message={action?.waitReason || t('journals.submission.manual_needed')}
          description={action?.description}
        />

        <Card size="small">
          <SectionCaption>{t('journals.submission.current_phase')}</SectionCaption>

          <SummaryText>{action ? JOURNAL_SUBMISSION_PHASE_LABELS[action.phase] : '-'}</SummaryText>

          <SectionCaption style={{ marginTop: 12 }}>{t('journals.submission.what_to_do_now')}</SectionCaption>

          <PreflightList>
            {action?.instructions.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </PreflightList>
        </Card>

        <Alert type="info" showIcon message={t('journals.submission.wait_done_hint')} />
      </Space>
    </Modal>
  )
}

const ConsoleMessageCard: FC<{
  message: JournalSubmissionConsoleMessage
  t: (key: string) => string
}> = ({ message, t }) => {
  return (
    <LogCard>
      <LogHeader>
        <Space wrap>
          <Tag color={getMessageColor(message.type)}>{getMessageLabel(message.type, t)}</Tag>

          {message.phase && <Tag>{JOURNAL_SUBMISSION_PHASE_LABELS[message.phase]}</Tag>}

          {message.toolName && <Tag color="blue">{message.toolName}</Tag>}
        </Space>

        <LogTime>{formatTime(message.createdAt)}</LogTime>
      </LogHeader>

      <LogTitle>{message.title}</LogTitle>

      <LogText>{message.text}</LogText>

      {message.detail && <LogDetail>{message.detail}</LogDetail>}
    </LogCard>
  )
}

function getMessageColor(type: JournalSubmissionConsoleMessage['type']): string {
  switch (type) {
    case 'goal':
      return 'purple'

    case 'step':
      return 'blue'

    case 'tool':
      return 'cyan'

    case 'warning':
      return 'gold'

    case 'waiting':
      return 'orange'

    case 'success':
      return 'success'

    case 'error':
      return 'error'

    default:
      return 'default'
  }
}

function getMessageLabel(type: JournalSubmissionConsoleMessage['type'], t: (key: string) => string): string {
  switch (type) {
    case 'goal':
      return t('journals.submission.msg_goal')

    case 'step':
      return t('journals.submission.msg_step')

    case 'tool':
      return t('journals.submission.msg_tool')

    case 'warning':
      return t('journals.submission.msg_warning')

    case 'waiting':
      return t('journals.submission.msg_waiting')

    case 'success':
      return t('journals.submission.msg_success')

    case 'error':
      return t('journals.submission.msg_error')

    default:
      return t('journals.submission.msg_system')
  }
}

function formatTime(value: string): string {
  const date = new Date(value)

  if (Number.isNaN(date.getTime())) {
    return value
  }

  return date.toLocaleString('zh-CN', {
    month: '2-digit',

    day: '2-digit',

    hour: '2-digit',

    minute: '2-digit',

    second: '2-digit'
  })
}

const JournalSubmissionPage: FC = () => {
  const { id, sessionId } = useParams<{ id: string; sessionId: string }>()

  return <JournalSubmissionPageContent projectId={id} sessionId={sessionId} active />
}

export default JournalSubmissionPage

const PageScope = styled.div`
  --journal-submission-shell-background: transparent;
  --journal-submission-panel-background: rgba(255, 255, 255, 0.98);
  --journal-submission-surface-border: rgba(15, 23, 42, 0.08);
  --journal-submission-panel-shadow: 0 12px 32px rgba(15, 23, 42, 0.04);
  --journal-submission-address-background: rgba(255, 255, 255, 0.9);
  --journal-submission-address-inner-highlight: rgba(255, 255, 255, 0.8);
  --journal-submission-browser-card-background: #ffffff;
  --journal-submission-browser-shadow: 0 14px 36px rgba(15, 23, 42, 0.05);
  --journal-submission-browser-canvas-background:
    linear-gradient(180deg, rgba(248, 250, 252, 0.92), rgba(255, 255, 255, 0.98));
  --journal-submission-browser-overlay-background:
    linear-gradient(180deg, rgba(248, 250, 252, 0.96), rgba(241, 245, 249, 0.98));
  --journal-submission-collapse-background: rgba(255, 255, 255, 0.94);
  --journal-submission-collapse-header-background: rgba(255, 255, 255, 0.94);
  --journal-submission-collapse-body-background: rgba(255, 255, 255, 0.94);
  --journal-submission-collapse-divider: rgba(15, 23, 42, 0.06);
  --journal-submission-log-background: #ffffff;
  --journal-submission-log-detail-background: rgba(15, 23, 42, 0.05);
  --journal-submission-idle-dot: rgba(15, 23, 42, 0.2);

  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  background: var(--journal-submission-shell-background);

  body[theme-mode='dark'] & {
    --journal-submission-panel-background:
      linear-gradient(180deg, rgba(8, 13, 22, 0.96), rgba(12, 18, 30, 0.98));
    --journal-submission-surface-border: rgba(148, 163, 184, 0.18);
    --journal-submission-panel-shadow:
      0 20px 44px rgba(2, 6, 23, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.04);
    --journal-submission-address-background: rgba(8, 13, 22, 0.86);
    --journal-submission-address-inner-highlight: rgba(255, 255, 255, 0.04);
    --journal-submission-browser-card-background: #0b1220;
    --journal-submission-browser-shadow:
      0 24px 48px rgba(2, 6, 23, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.03);
    --journal-submission-browser-canvas-background:
      radial-gradient(circle at 50% 16%, rgba(59, 130, 246, 0.12), transparent 34%),
      linear-gradient(180deg, rgba(4, 9, 17, 0.98), rgba(10, 16, 27, 0.98));
    --journal-submission-browser-overlay-background:
      linear-gradient(180deg, rgba(8, 13, 22, 0.95), rgba(13, 19, 31, 0.98));
    --journal-submission-collapse-background: rgba(15, 23, 42, 0.82);
    --journal-submission-collapse-header-background: rgba(15, 23, 42, 0.84);
    --journal-submission-collapse-body-background: rgba(11, 18, 32, 0.86);
    --journal-submission-collapse-divider: rgba(148, 163, 184, 0.12);
    --journal-submission-log-background:
      linear-gradient(180deg, rgba(9, 14, 24, 0.9), rgba(15, 23, 42, 0.82));
    --journal-submission-log-detail-background: rgba(15, 23, 42, 0.72);
    --journal-submission-idle-dot: rgba(148, 163, 184, 0.38);
  }

  .ant-empty-description {
    color: var(--color-text-3);
  }
`

const Container = styled.div`

  width: 100%;

  min-width: 0;

  flex: 1;

  min-height: 0;

  padding: 14px;

  display: flex;

  flex-direction: column;

  overflow: hidden;

  @media (max-width: 1280px) {

    overflow: auto;

  }

  @media (max-width: 768px) {

    padding: 10px;

  }

  @media (max-width: 520px) {

    padding: 8px;

  }

`

const NavLeft = styled.div`

  display: flex;

  align-items: center;

  gap: 14px;

  min-width: 0;

  flex: 1;

  flex-wrap: wrap;



  @media (max-width: 768px) {

    align-items: flex-start;

    gap: 10px;

    width: 100%;

  }

`

const SubmissionNavbarCenter = styled(NavbarCenter)`

  justify-content: space-between;

  gap: 16px;

  flex-wrap: wrap;



  @media (max-width: 768px) {

    align-items: flex-start;

    justify-content: flex-start;

    gap: 12px;

  }

`

const TitleBlock = styled.div`

  min-width: 0;

  flex: 1;

`

const Title = styled.div`

  font-size: 20px;

  font-weight: 700;

  line-height: 1.25;

  word-break: break-word;



  @media (max-width: 768px) {

    font-size: 18px;

  }

`

const SubTitle = styled.div`

  margin-top: 4px;

  color: var(--color-text-2);

`

const WorkspaceGrid = styled.div<{ $sidebarCollapsed: boolean }>`

  flex: 1;

  min-width: 0;

  min-height: 0;

  height: 100%;

  position: relative;

  display: grid;

  grid-template-columns: ${({ $sidebarCollapsed }) => ($sidebarCollapsed ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) 340px')};

  grid-template-areas: ${({ $sidebarCollapsed }) => ($sidebarCollapsed ? "'browser'" : "'browser sidebar'")};

  grid-template-rows: minmax(0, 1fr);

  gap: 14px;

  align-items: stretch;

  overflow: hidden;

  @media (max-width: 1280px) {

    height: auto;

    grid-template-columns: minmax(0, 1fr);

    grid-template-areas:
      'browser'
      'sidebar';

    grid-template-rows: auto auto;

    overflow: visible;

    align-items: start;

  }

  @media (max-width: 768px) {

    gap: 10px;

  }

`

const BrowserPanel = styled.div<{ $sidebarCollapsed: boolean }>`

  grid-area: browser;

  min-width: 0;

  min-height: 0;

  height: 100%;

  display: flex;

  flex-direction: column;

  align-self: stretch;

  gap: 12px;

  padding-right: ${({ $sidebarCollapsed }) => ($sidebarCollapsed ? '72px' : '0')};

  overflow: hidden;

  @media (max-width: 1280px) {

    height: auto;

    overflow: visible;

    gap: 10px;

  }

`

const BrowserTopBar = styled(Card)`

  border-radius: 18px;

  background: var(--journal-submission-panel-background);

  border: 1px solid var(--journal-submission-surface-border);

  box-shadow: var(--journal-submission-panel-shadow);



  .ant-card-body {

    display: flex;

    align-items: center;

    justify-content: space-between;

    gap: 16px;

    flex-wrap: wrap;

    padding: 14px 16px;

  }



  @media (max-width: 960px) {

    .ant-card-body {

      align-items: stretch;

      flex-direction: column;

    }

  }



  @media (max-width: 768px) {

    .ant-card-body {

      padding: 12px;

      gap: 12px;

    }

  }

`

const ToolbarActions = styled.div`

  display: flex;

  align-items: center;

  justify-content: flex-end;

  gap: 8px;

  flex: 1 1 320px;

  min-width: min(100%, 320px);

  flex-wrap: wrap;



  .ant-btn {

    height: 40px;

    border-radius: 12px;

    font-weight: 600;

    padding-inline: 14px;

  }



  @media (max-width: 960px) {

    width: 100%;

    justify-content: stretch;



    .ant-btn {

      flex: 1 1 calc(50% - 4px);

      min-width: 0;

      justify-content: center;

    }

  }



  @media (max-width: 520px) {

    .ant-btn {

      flex-basis: 100%;

    }

  }

`

const BrowserTopLeft = styled.div`

  display: flex;

  align-items: center;

  gap: 12px;

  flex: 1 1 360px;

  min-width: 0;

  flex-wrap: wrap;



  @media (max-width: 768px) {

    align-items: flex-start;

    flex-direction: column;

    gap: 8px;

    width: 100%;

  }

`

const BrowserStateGroup = styled.div`

  display: flex;

  gap: 8px;

  min-width: 0;

  flex-wrap: wrap;



  .ant-tag {

    margin-inline-end: 0;

  }

`

const PanelTitle = styled.div`

  font-size: 18px;

  font-weight: 700;

  color: var(--color-text);

`

const BrowserAddressBar = styled.div`

  display: grid;

  grid-template-columns: auto minmax(0, 1fr);

  align-items: center;

  gap: 12px;

  padding: 10px 12px;

  border-radius: 16px;

  background: var(--journal-submission-address-background);

  border: 1px solid var(--journal-submission-surface-border);

  box-shadow: inset 0 1px 0 var(--journal-submission-address-inner-highlight);

  min-width: 0;



  @media (max-width: 768px) {

    grid-template-columns: 1fr;

    align-items: stretch;

  }

`

const BrowserNavGroup = styled.div`

  display: inline-flex;

  align-items: center;

  gap: 6px;

  flex-shrink: 0;



  .ant-btn {

    height: 38px;

    border-radius: 12px;

    font-weight: 600;

    padding-inline: 12px;

  }



  @media (max-width: 768px) {

    display: grid;

    grid-template-columns: repeat(3, minmax(0, 1fr));

    width: 100%;



    .ant-btn {

      width: 100%;

      padding-inline: 8px;

    }

  }

  body[theme-mode='dark'] & .ant-btn {
    background: rgba(15, 23, 42, 0.72);
    border-color: rgba(148, 163, 184, 0.18);
    color: var(--color-text);
  }

  body[theme-mode='dark'] & .ant-btn:hover:not(:disabled) {
    background: rgba(30, 41, 59, 0.88);
    border-color: rgba(96, 165, 250, 0.26);
    color: #f8fafc;
  }

  body[theme-mode='dark'] & .ant-btn:disabled {
    background: rgba(15, 23, 42, 0.48);
    border-color: rgba(148, 163, 184, 0.12);
    color: rgba(226, 232, 240, 0.32);
  }

`

const BrowserAddressInput = styled(Input)`

  flex: 1;

  min-width: 0;



  &.ant-input-affix-wrapper {

    min-height: 40px;

    border-radius: 12px;

  }



  .ant-input-prefix {

    margin-right: 8px;

  }



  .ant-input-suffix {

    margin-left: 8px;

  }

`

const AddressDot = styled.span`

  width: 8px;

  height: 8px;

  border-radius: 999px;

  background: #52c41a;

  display: inline-flex;

  flex-shrink: 0;

`

const AddressHint = styled.span`

  color: var(--color-text-3);

  font-size: 12px;

  white-space: nowrap;

`

const StatusStrip = styled.div`

  display: flex;

  flex-direction: column;

  gap: 10px;

`

const BrowserViewportCard = styled.div`

  flex: 1 1 auto;

  min-height: 0;

  height: 100%;

  display: flex;

  flex-direction: column;

  border-radius: 18px;

  overflow: hidden;

  border: 1px solid var(--journal-submission-surface-border);

  background: var(--journal-submission-browser-card-background);

  box-shadow: var(--journal-submission-browser-shadow);

  @media (max-width: 1280px) {

    flex: none;

    height: clamp(320px, 48vh, 560px);

  }

  @media (max-width: 768px) {

    height: clamp(260px, 40vh, 420px);

  }

`

const BrowserWrapper = styled.div`

  width: 100%;

  display: flex;

  flex: 1 1 auto;

  height: 100%;

  min-height: 100%;

  position: relative;

  overflow: hidden;

  background: var(--journal-submission-browser-canvas-background);

  & > webview {

    flex: 1 1 auto;

    width: 100%;

    height: 100%;

    min-height: 0;

  }

`

const BrowserLockOverlay = styled.div`

  position: absolute;

  inset: 0;

  display: flex;

  flex-direction: column;

  align-items: center;

  justify-content: center;

  gap: 10px;

  padding: 24px;

  text-align: center;

  background: var(--journal-submission-browser-overlay-background);

  backdrop-filter: blur(12px);

  z-index: 2;

`

const BrowserLockTitle = styled.div`

  font-size: 18px;

  font-weight: 700;

  color: var(--color-text);

`

const BrowserLockText = styled.div`

  max-width: 420px;

  color: var(--color-text-2);

  line-height: 1.7;

`

const SidebarPanel = styled(Card)`

  grid-area: sidebar;

  display: flex;

  flex-direction: column;

  align-self: stretch;

  min-width: 0;

  min-height: 0;

  height: 100%;

  max-height: 100%;

  border-radius: 18px;

  background: var(--journal-submission-panel-background);

  border: 1px solid var(--journal-submission-surface-border);

  box-shadow: var(--journal-submission-panel-shadow);

  overflow: hidden;

  .ant-card-body {

    height: 100%;

    display: flex;

    flex: 1 1 auto;

    flex-direction: column;

    min-height: 0;

    padding: 0;

  }

  @media (max-width: 1280px) {

    height: auto;

    max-height: min(46vh, 420px);

  }

  @media (max-width: 768px) {

    max-height: min(42vh, 360px);

    .ant-card-body {

      padding: 0;

    }

  }

`

const SidebarCollapsedDock = styled.div`

  position: absolute;

  top: 50%;

  right: 0;

  transform: translateY(-50%);

  z-index: 4;

  pointer-events: auto;

  @media (max-width: 768px) {

    top: auto;

    bottom: 16px;

    transform: none;

  }

`

const SidebarDockButton = styled(Button)`

  height: auto;

  padding: 10px 12px;

  border-radius: 14px 0 0 14px;

  box-shadow: 0 12px 28px rgba(15, 23, 42, 0.12);

  border-right: none;

  body[theme-mode='dark'] & {
    background: rgba(8, 13, 22, 0.94);
    border-color: rgba(148, 163, 184, 0.18);
    color: var(--color-text);
  }

  body[theme-mode='dark'] &:hover {
    background: rgba(15, 23, 42, 0.98);
    border-color: rgba(96, 165, 250, 0.26);
    color: #f8fafc;
  }

`

const SidebarTabsExtra = styled.div`

  display: inline-flex;

  align-items: center;

  justify-content: center;

  margin-right: 8px;

`

const SidebarPanelToggleBtn = styled(Button)`

  color: var(--color-text-2);

`

const SidebarTabs = styled(Tabs)`

  flex: 1;

  min-height: 0;



  .ant-tabs-nav {

    margin: 0;

    padding: 14px 16px 0;

  }



  .ant-tabs-content-holder,

  .ant-tabs-content,

  .ant-tabs-tabpane {

    height: 100%;

    min-height: 0;

  }



  .ant-tabs-content-holder {

    overflow: hidden;

  }

  .ant-tabs-nav::before {
    border-color: var(--journal-submission-surface-border);
  }



  @media (max-width: 768px) {

    .ant-tabs-nav {

      padding: 12px 12px 0;

    }

  }

`

const SidebarTabPane = styled.div`

  height: 100%;

  min-height: 0;

  display: flex;

  flex-direction: column;

  gap: 14px;

  padding: 14px 16px 16px;

  overflow: auto;

  @media (max-width: 768px) {

    padding: 12px;

    gap: 12px;

  }

`

const AssistTabPane = styled(SidebarTabPane)`

  gap: 12px;

  overflow: hidden;

`

const SummaryStack = styled.div`

  display: flex;

  flex-direction: column;

  gap: 8px;

`

const SummaryCollapseLabel = styled.div`

  min-width: 0;

  font-size: 13px;

  font-weight: 600;

  color: var(--color-text-1);

`

const SummaryCollapseExtra = styled.div`

  display: inline-flex;

  align-items: center;

  gap: 8px;

  max-width: 160px;

  font-size: 12px;

  color: var(--color-text-3);

  overflow: hidden;

  span {

    overflow: hidden;

    text-overflow: ellipsis;

    white-space: nowrap;

  }

`

const SummaryText = styled.div`

  line-height: 1.65;

  word-break: break-word;

`

const SummaryMetaRow = styled.div`

  display: inline-flex;

  align-items: center;

  gap: 8px;

  margin-bottom: 8px;

  color: var(--color-text-2);

  font-size: 12px;

`

const SummaryMetaText = styled.div`

  line-height: 1;

`

const SummaryDot = styled.span<{ $active: boolean }>`

  width: 8px;

  height: 8px;

  border-radius: 50%;

  background: ${({ $active }) => ($active ? '#1677ff' : 'var(--journal-submission-idle-dot)')};

`

const MessageList = styled.div`

  min-height: 0;

  max-height: min(42vh, 520px);

  overflow: auto;

  display: flex;

  flex-direction: column;

  gap: 10px;

  @media (max-width: 1280px) {

    max-height: min(32vh, 320px);

  }

  @media (max-width: 768px) {

    max-height: min(28vh, 260px);

  }

`

const LogCard = styled.div`

  padding: 12px;

  border-radius: 14px;

  border: 1px solid var(--journal-submission-surface-border);

  background: var(--journal-submission-log-background);

`

const LogHeader = styled.div`

  display: flex;

  justify-content: space-between;

  gap: 8px;

  align-items: center;

  flex-wrap: wrap;

`

const LogTime = styled.div`

  color: var(--color-text-3);

  font-size: 12px;

`

const LogTitle = styled.div`

  margin-top: 8px;

  font-weight: 700;

  color: var(--color-text);

`

const LogText = styled.div`

  margin-top: 6px;

  line-height: 1.6;

  white-space: pre-wrap;

  word-break: break-word;

`

const LogDetail = styled.pre`

  margin: 10px 0 0;

  padding: 10px;

  border-radius: 12px;

  background: var(--journal-submission-log-detail-background);

  white-space: pre-wrap;

  word-break: break-word;

  font-size: 12px;

  line-height: 1.5;

`

const SectionCaption = styled.div`

  font-size: 13px;

  font-weight: 700;

  margin-bottom: 8px;

`

const PreflightList = styled.ul`

  margin: 8px 0 0;

  padding-left: 20px;

  line-height: 1.7;

`

const FileFieldRow = styled.div`

  display: flex;

  gap: 8px;

  flex-wrap: wrap;

`

const AuthorHintRow = styled.div`

  display: flex;

  gap: 8px;

  flex-wrap: wrap;

  margin-bottom: 12px;

`
