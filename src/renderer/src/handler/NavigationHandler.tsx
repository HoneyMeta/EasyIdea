/**
 * Route-level side effects of the main window, mounted once by the router:
 * - keeps the workspace context (what the assistant knows about the current page) and the
 *   ResearchClaw "stay" state in step with the route;
 * - gives NavigationService the router's navigate;
 * - opens the provider settings on Cmd/Ctrl+comma;
 * - follows navigation requests sent by the main process (menu, mini window, PDF and note windows).
 */
import NavigationService from '@renderer/services/NavigationService'
import {
  REFERENCE_FOCUS_BLOCK_EVENT,
  REFERENCE_FOCUS_BLOCK_STORAGE_PREFIX
} from '@renderer/services/ReferenceCitationNavigation'
import { resolveResearchClawStayContext } from '@renderer/services/ResearchClawStayContextService'
import WritingWorkspaceFocusService, {
  type WritingWorkspaceFocusRequest
} from '@renderer/services/WritingWorkspaceFocusService'
import { type AppDispatch, useAppDispatch, useAppSelector } from '@renderer/store'
import { setResearchClawTaskState } from '@renderer/store/researchClaw'
import { setWorkspaceContext } from '@renderer/store/workspaceContext'
import { navigateWithNavigationGuard } from '@renderer/utils/navigationGuard'
import { IpcChannel } from '@shared/IpcChannel'
import { useEffect } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import { type NavigateFunction, useLocation, useNavigate } from 'react-router-dom'

type StayContext = Awaited<ReturnType<typeof resolveResearchClawStayContext>>

/** The workspace context with nothing known about the page but its route. */
const blankContext = (route: string) => ({
  route,
  moduleKey: null,
  projectId: null,
  projectLabel: null,
  entityType: null,
  entityId: null,
  entityLabel: null,
  label: null,
  promptContext: null
})

/** Publishes the context of `route`: blank at once, then whatever the stay-context service works out. */
function useRouteContext(dispatch: AppDispatch, route: string) {
  useEffect(() => {
    let current = true
    dispatch(setWorkspaceContext(blankContext(route)))
    dispatch(setResearchClawTaskState({ currentStayRoute: route, currentStayLabel: null, currentStayContext: null }))

    const publish = (context: StayContext | null) => {
      if (!current) return
      const known = context ?? blankContext(route)
      dispatch(
        setWorkspaceContext({
          route: known.route,
          moduleKey: known.moduleKey,
          projectId: known.projectId,
          projectLabel: known.projectLabel,
          entityType: known.entityType,
          entityId: known.entityId,
          entityLabel: known.entityLabel,
          label: known.label,
          promptContext: known.promptContext
        })
      )
      dispatch(
        setResearchClawTaskState({
          boundProjectName: known.projectLabel,
          currentProjectId: known.projectId,
          currentStayRoute: known.route,
          currentStayLabel: known.label,
          currentStayContext: known.promptContext
        })
      )
    }
    resolveResearchClawStayContext(route).then(publish, () => publish(null))

    return () => {
      current = false
    }
  }, [dispatch, route])
}

/** The writing-workspace fields a focus request may carry; anything else in the payload is dropped. */
const FOCUS_FIELDS = [
  'filePath',
  'pdfPath',
  'showPdfPreview',
  'showCompileLog',
  'assistantInput',
  'assistantInternalSystemPrompt',
  'assistantAutoSend',
  'assistantMode',
  'lineNumber',
  'pdfAnnotationApply',
  'focusMainWindow'
] as const

type NoteFocusRequest = { projectId?: string; referenceId?: string; blockId?: string }

/** What the main process may ask the main window to show, by channel. */
function mainProcessRoutes(navigate: NavigateFunction): Record<string, (payload: any) => void> {
  return {
    // the About item of the macOS app menu
    [IpcChannel.Windows_NavigateToAbout]: () => navigateWithNavigationGuard(navigate, '/settings/general'),
    [IpcChannel.ResearchClaw_MainWindowNavigate]: (payload?: { route?: string }) => {
      if (payload?.route) navigate(payload.route)
    },
    [IpcChannel.Writing_RequestWorkspaceFocus]: (payload?: Partial<WritingWorkspaceFocusRequest>) => {
      if (!payload?.projectId || !payload.itemId) return
      const request: WritingWorkspaceFocusRequest = { projectId: payload.projectId, itemId: payload.itemId }
      for (const field of FOCUS_FIELDS) Object.assign(request, { [field]: payload[field] })
      WritingWorkspaceFocusService.requestFocus(request)
      navigate(`/project/${payload.projectId}/writing`)
    },
    // a block to scroll to is left in sessionStorage for the reference viewer, which is told to look
    [IpcChannel.ReadingNote_RequestWorkspaceFocus]: (payload?: NoteFocusRequest) => {
      if (!payload?.projectId || !payload.referenceId) return
      const { projectId, referenceId, blockId } = payload
      if (blockId) window.sessionStorage.setItem(`${REFERENCE_FOCUS_BLOCK_STORAGE_PREFIX}${referenceId}`, blockId)
      navigate(`/project/${projectId}/references/view/${referenceId}`)
      if (blockId) window.dispatchEvent(new CustomEvent(REFERENCE_FOCUS_BLOCK_EVENT))
    }
  }
}

const NavigationHandler = () => {
  const dispatch = useAppDispatch()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const settingsShortcutOn = useAppSelector(
    ({ shortcuts }) => shortcuts.shortcuts.find((shortcut) => shortcut.key === 'show_settings')?.enabled
  )

  useRouteContext(dispatch, pathname)

  useEffect(() => {
    NavigationService.setNavigate(navigate)
  }, [navigate])

  // "!" separates the two key combinations, since "," is part of them
  useHotkeys(
    'meta+, ! ctrl+,',
    () => {
      if (!pathname.startsWith('/settings')) navigateWithNavigationGuard(navigate, '/settings/provider')
    },
    { splitKey: '!', enableOnContentEditable: true, enableOnFormTags: true, enabled: settingsShortcutOn }
  )

  useEffect(() => {
    const unsubscribers = Object.entries(mainProcessRoutes(navigate)).map(([channel, follow]) =>
      window.electron.ipcRenderer.on(channel, (_event, payload) => follow(payload))
    )
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe())
  }, [navigate])

  return null
}

export default NavigationHandler
