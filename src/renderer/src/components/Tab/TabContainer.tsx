/**
 * The window's top bar of tabs and the area below it. Every route belongs to a tab
 * (see tabIdentity): visiting a route focuses its tab, opening it first when needed, and the tab
 * remembers the last path shown in it. Tabs can be reordered by dragging and closed (not home); on
 * the right sit the update, archive, enterprise, task, notification, account and settings buttons.
 */
import { Gear, X } from '@phosphor-icons/react'
import BackgroundTaskCenterButton from '@renderer/components/app/BackgroundTaskCenterButton'
import NotificationBell from '@renderer/components/app/NotificationBell'
import { Sortable, useDndReorder } from '@renderer/components/dnd'
import GitPanelDrawer from '@renderer/components/Git/GitPanelDrawer'
import HorizontalScrollContainer from '@renderer/components/HorizontalScrollContainer'
import ProjectSubTabsPool from '@renderer/components/Project/ProjectSubTabsPool'
import TopTabRoutesPool, { isCurrentLocationHandledByTopTabRoutePool } from '@renderer/components/Tab/TopTabRoutesPool'
import { isLinux } from '@renderer/config/constant'
import { useFullscreen } from '@renderer/hooks/useFullscreen'
import { useProject } from '@renderer/hooks/useProjects'
import { useSettings } from '@renderer/hooks/useSettings'
import UpdateAppButton from '@renderer/pages/home/components/UpdateAppButton'
import { getDataHubTabIdFromPath } from '@renderer/pages/project/datahub/datahubTabs'
import { isJournalSubmissionPath, parseProjectSubTabPath } from '@renderer/pages/project/projectSubTabRoutes'
import { getDocxEditorSession } from '@renderer/pages/project/writing/writingDocxSessionStore'
import { isQuickDocxDirty } from '@renderer/pages/quick-docx/quickDocxDirtyRegistry'
import { parseQuickDocxTabId } from '@renderer/services/docxOpen/quickDocxRoute'
import tabsService from '@renderer/services/TabsService'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import type { Tab } from '@renderer/store/tabs'
import { addTab, setActiveTab, setTabs, updateTab } from '@renderer/store/tabs'
import { navigateWithNavigationGuard } from '@renderer/utils/navigationGuard'
import { Button } from 'antd'
import type { ReactNode, RefObject } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'

import JournalSubmissionTabsPool from '../Submission/JournalSubmissionTabsPool'
import WindowControls from '../WindowControls'
import AccountMenu, { EnterpriseButton } from './AccountMenu'
import ArchiveButton, { useArchiveState } from './ArchiveButton'
import * as S from './styles'
import { iconForTab, isHomePathname, tabIdForPath } from './tabIdentity'
import { useTabTitles } from './useTabTitles'

const DEFAULT_SETTINGS_PATH = '/settings/provider'
/** Settings page shown last; the gear button returns to it. */
let settingsPath = DEFAULT_SETTINGS_PATH

/** The tab strip scrolls sideways; its gaps keep the window draggable (see styles). */
const TAB_SCROLLER = { gap: '6px', className: 'tab-scroll-container' }
const dropTab = (tabId: string) => tabsService.closeTab(tabId)

/** Elements marked with this attribute must never scroll (each tab's page scrolls inside them). */
const SCROLL_GUARD = 'data-tab-scroll-guard'

function resetGuardedScroll(root: HTMLElement | null) {
  if (!root) return
  const guarded = [root, ...Array.from(root.querySelectorAll<HTMLElement>(`[${SCROLL_GUARD}]`))]
  for (const element of guarded) {
    if (element.hasAttribute(SCROLL_GUARD) && element.scrollTop !== 0) element.scrollTop = 0
  }
}

/** Keeps the guarded containers of the tab area at the top whatever scrolls them (focus, anchors, resize). */
function useScrollGuard(root: RefObject<HTMLDivElement | null>, deps: unknown[]) {
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => resetGuardedScroll(root.current), deps)
  useEffect(() => {
    const element = root.current
    if (!element) return
    const onScroll = (event: Event) => {
      if (event.target instanceof HTMLElement && event.target.hasAttribute(SCROLL_GUARD))
        resetGuardedScroll(event.target)
    }
    const onResize = () => resetGuardedScroll(root.current)
    // and once more after the next two frames, when lazily mounted pages have laid out
    let second = 0
    const first = window.requestAnimationFrame(() => {
      onResize()
      second = window.requestAnimationFrame(onResize)
    })
    element.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      element.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
      window.cancelAnimationFrame(first)
      window.cancelAnimationFrame(second)
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}

/** Old datahub tabs had ids of their own ('datahub-…'); give them the current ids, merging duplicates. */
function withCurrentDataHubIds(tabs: Tab[]): Tab[] {
  const result: Tab[] = []
  for (const tab of tabs) {
    const id = tab.id.startsWith('datahub-') ? getDataHubTabIdFromPath(tab.path) || tab.id : tab.id
    if (!result.some((kept) => kept.id === id)) result.push(id === tab.id ? tab : { ...tab, id })
  }
  return result
}

export default function TabsContainer({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const location = useLocation()
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const { tabs, activeTabId } = useAppSelector((state) => state.tabs)
  const fullscreen = useFullscreen()
  const { useSystemTitleBar } = useSettings()
  const titleOf = useTabTitles(tabs)
  const contentRef = useRef<HTMLDivElement>(null)

  const { pathname } = location
  const here = `${pathname}${location.search || ''}`

  // the project of the current route, for the archive button
  const projectId = pathname.split('/')[1] === 'project' ? pathname.split('/')[2] || undefined : undefined
  const { project } = useProject(projectId)
  const archive = useArchiveState(projectId, project?.dataPath)
  const [gitDrawerOpen, setGitDrawerOpen] = useState(false)
  const refreshArchive = archive.refresh
  useEffect(() => {
    if (!projectId) setGitDrawerOpen(false)
  }, [projectId])
  useEffect(() => {
    void refreshArchive()
  }, [gitDrawerOpen, refreshArchive])

  useScrollGuard(contentRef, [activeTabId, pathname, tabs.length])

  useEffect(() => {
    const current = withCurrentDataHubIds(tabs)
    const unchanged =
      current.length === tabs.length && current.every((tab, at) => tab.id === tabs[at].id && tab.path === tabs[at].path)
    if (unchanged) return
    dispatch(setTabs(current))
    if (!activeTabId.startsWith('datahub-')) return
    const legacy = tabs.find((tab) => tab.id === activeTabId)
    const renamed = legacy && getDataHubTabIdFromPath(legacy.path)
    if (renamed) dispatch(setActiveTab(renamed))
  }, [activeTabId, dispatch, tabs])

  // the route decides the active tab
  useEffect(() => {
    const id = tabIdForPath(pathname)
    const open = tabs.find((tab) => tab.id === id)
    const home = isHomePathname(pathname)
    if (open) {
      dispatch(setActiveTab(open.id))
      if (open.path !== here && !home) dispatch(updateTab({ id: open.id, updates: { path: here } }))
    } else if (!home && pathname !== '/settings') {
      dispatch(addTab({ id, path: here }))
    }
    if (home) dispatch(setActiveTab('home'))
    if (pathname.startsWith('/settings/')) settingsPath = pathname
    // the tabs only matter to find an open tab; re-running on every change of them would loop
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [here, dispatch, pathname, tabs])

  /** Closes a tab, unless the page asks first: a guarded project page, or a quick document with edits. */
  const requestClose = (tabId: string) => {
    const guard = (
      window as { __easyideaNavigationGuard?: { shouldBlock?: () => boolean; showWarning: (path: string) => void } }
    ).__easyideaNavigationGuard
    if (guard && tabId === activeTabId && tabId.startsWith('project:') && guard.shouldBlock?.()) {
      // the page closes the tab itself once the user confirmed
      return guard.showWarning(`__close_tab__:${tabId}`)
    }
    const document = parseQuickDocxTabId(tabId)
    if (document && isQuickDocxDirty(document)) return askToSave(tabId, document)
    dropTab(tabId)
  }

  /** Save / don't save / cancel for a quick document; Esc and the close icon cancel. */
  const askToSave = (tabId: string, document: string) => {
    const dialog = window.modal.confirm({
      title: t('coding.unsavedChanges'),
      content: t('coding.unsavedChangesDesc'),
      okText: t('common.save'),
      cancelText: t('common.cancel'),
      closable: true,
      maskClosable: false,
      footer: (_, { OkBtn, CancelBtn }) => (
        <>
          <CancelBtn />
          <Button
            danger
            onClick={() => {
              dialog.destroy()
              dropTab(tabId)
            }}>
            {t('coding.dontSave')}
          </Button>
          <OkBtn />
        </>
      ),
      onOk: async () => {
        const session = getDocxEditorSession(document)
        if (!(session && (await session.save()))) {
          window.toast.error(session?.getLastSaveError?.() || t('writing.docx.saveFailed'))
          // keep the dialog open: the edits are still only in the editor
          throw new Error('save failed')
        }
        dropTab(tabId)
      }
    })
  }

  /** Navigating closes a Word context menu that would otherwise stay open over the next page. */
  const go = (path: string) => {
    window.dispatchEvent(new Event('easyidea:dismiss-docx-context-menu'))
    navigateWithNavigationGuard(navigate, path)
  }

  const reorder = useDndReorder<Tab>({
    originalList: tabs,
    filteredList: tabs,
    itemKey: 'id',
    onUpdate: (reordered) => dispatch(setTabs(reordered))
  })

  const renderTab = (tab: Tab) => {
    const title = titleOf(tab.id)
    const closable = tab.id !== 'home'
    return (
      <S.TabChip
        key={tab.id}
        title={title}
        $active={tab.id === activeTabId}
        onClick={() => go(tab.path)}
        onAuxClick={(event) => {
          if (event.button !== 1 || !closable) return
          event.preventDefault()
          event.stopPropagation()
          requestClose(tab.id)
        }}>
        <S.ChipHead>
          <S.ChipIcon>{iconForTab(tab.id)}</S.ChipIcon>
          <S.ChipTitle>{title}</S.ChipTitle>
        </S.ChipHead>
        {closable && (
          <S.ChipClose
            className="close-button"
            data-no-dnd
            onClick={(event) => {
              event.stopPropagation()
              requestClose(tab.id)
            }}>
            <X size={12} />
          </S.ChipClose>
        )}
      </S.TabChip>
    )
  }

  const pooled =
    isJournalSubmissionPath(pathname) ||
    Boolean(parseProjectSubTabPath(pathname)) ||
    isCurrentLocationHandledByTopTabRoutePool(here, tabs)

  return (
    <S.Shell>
      <S.Bar $fullscreen={fullscreen}>
        <HorizontalScrollContainer {...TAB_SCROLLER} dependencies={[tabs]}>
          <Sortable
            items={tabs}
            itemKey="id"
            layout="list"
            horizontal
            gap="6px"
            onSortEnd={reorder.onSortEnd}
            className="tabs-sortable"
            renderItem={renderTab}
          />
        </HorizontalScrollContainer>
        <S.Tools style={{ paddingRight: isLinux && useSystemTitleBar ? '12px' : undefined }}>
          <UpdateAppButton />
          {projectId && project?.dataPath && (
            <ArchiveButton
              status={archive.status}
              changes={archive.changes}
              drawerOpen={gitDrawerOpen}
              onToggle={() => setGitDrawerOpen((open) => !open)}
            />
          )}
          <EnterpriseButton />
          <BackgroundTaskCenterButton />
          <NotificationBell />
          <AccountMenu
            onOpenSettings={() => {
              settingsPath = DEFAULT_SETTINGS_PATH
              navigateWithNavigationGuard(navigate, DEFAULT_SETTINGS_PATH)
            }}
          />
          <S.SettingsEntry onClick={() => go(settingsPath)} $active={activeTabId === 'settings'}>
            <Gear size={16} />
          </S.SettingsEntry>
        </S.Tools>
        <GitPanelDrawer
          open={gitDrawerOpen}
          onClose={() => setGitDrawerOpen(false)}
          projectId={projectId}
          projectDataPath={project?.dataPath}
          projectName={project?.name}
        />
        <WindowControls />
      </S.Bar>
      <S.Content ref={contentRef} data-tab-scroll-guard="tab-content">
        <TopTabRoutesPool />
        <ProjectSubTabsPool />
        <JournalSubmissionTabsPool />
        {pooled ? null : children}
      </S.Content>
    </S.Shell>
  )
}
