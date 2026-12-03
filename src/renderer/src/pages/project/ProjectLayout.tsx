import {
  Archive,
  BookOpen,
  Brain,
  CaretLeft,
  CaretRight,
  Code,
  Database,
  FileText,
  MagnifyingGlass,
  Package,
  Presentation,
  Users
} from '@phosphor-icons/react'
import PageLoading from '@renderer/components/PageLoading'
import { RouteActivityProvider, useRouteActivity } from '@renderer/context/RouteActivityContext'
import { useProjectAutoSave } from '@renderer/hooks/useProjectAutoSave'
import { useProject } from '@renderer/hooks/useProjects'
import { ProjectService } from '@renderer/services/ProjectService'
import { TOUR_END_EVENT, TOUR_START_EVENT, type TourId, type TourLifecycleDetail } from '@renderer/services/TourService'
import { setActiveProject } from '@renderer/store/project'
import { navigateWithNavigationGuard } from '@renderer/utils/navigationGuard'
import { Tooltip } from 'antd'
import type { FC } from 'react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch } from 'react-redux'
import { matchPath, useLocation, useNavigate, useOutlet, useParams } from 'react-router-dom'
import styled from 'styled-components'

import { loadProjectModuleNavCollapsed, saveProjectModuleNavCollapsed } from './projectModuleNavState'
import { shouldHideProjectModuleNav } from './projectSubTabRoutes'
const PROJECT_TOUR_IDS: ReadonlySet<TourId> = new Set([
  'idea',
  'coding',
  'writing',
  'report',
  'datahub',
  'references',
  'journals',
  'authors',
  'skills'
])

const modules = [
  {
    key: 'idea',
    icon: Brain,
    labelKey: 'projects.modules.idea',
    descriptionKey: 'tour.project.idea.description',
    descriptionFallback: 'AI 驱动的思维导图，帮你快速梳理研究思路、生成创新点子！'
  },
  {
    key: 'coding',
    icon: Code,
    labelKey: 'projects.modules.coding',
    descriptionKey: 'tour.project.coding.description',
    descriptionFallback: 'AI 辅助编程环境，自动生成代码、调试和优化，让编程更高效！'
  },
  {
    key: 'writing',
    icon: FileText,
    labelKey: 'projects.modules.writing',
    descriptionKey: 'tour.project.writing.description',
    descriptionFallback: 'LaTeX + Word AI 双引擎，AI 起草润色、配图降重，写作一路加速！'
  },
  {
    key: 'report',
    icon: Presentation,
    labelKey: 'projects.modules.report',
    descriptionKey: 'tour.project.report.description',
    descriptionFallback: '智能 PPT 生成器，一键将研究成果转化为精美演示文稿！'
  },
  {
    key: 'datahub',
    icon: Database,
    labelKey: 'projects.modules.datahub',
    descriptionKey: 'tour.project.datahub.description',
    descriptionFallback: '基于其它模块和想法，一键生成科研图表，支持AI生图。'
  },
  {
    key: 'references',
    icon: BookOpen,
    labelKey: 'projects.modules.references',
    descriptionKey: 'tour.project.references.description',
    descriptionFallback: '智能文献管理，自动解析 PDF、提取引用信息，一键导入！'
  },
  {
    key: 'memory',
    icon: Archive,
    labelKey: 'projects.modules.memory',
    descriptionKey: 'projects.moduleNav.descriptions.memory',
    descriptionFallback: '管理当前项目的 OpenCode 记忆，保留可复用的项目知识。'
  },
  {
    key: 'authors',
    icon: Users,
    labelKey: 'projects.modules.authors',
    descriptionKey: 'tour.project.authors.description',
    descriptionFallback: '管理论文作者信息，支持 CRediT 贡献声明，与 PPT 联动！'
  },
  // git 模块已由右上角 Git 面板（抽屉+全屏）取代，不再出现在左侧导航；路由保留供全屏跳转
  {
    key: 'journals',
    icon: MagnifyingGlass,
    labelKey: 'projects.modules.journals',
    descriptionKey: 'projects.moduleNav.descriptions.journals',
    descriptionFallback: '筛选目标期刊、查看投稿要求并评估匹配度，缩短选刊时间。'
  }
]

const secondaryModules = [
  {
    key: 'skills',
    icon: Package,
    labelKey: 'projects.modules.skills',
    descriptionKey: 'projects.skills.subtitle',
    descriptionFallback: '统一管理项目级与全局 Skills 的安装、启用和模块绑定'
  }
]

const moduleFlowGroups = [
  {
    key: 'prepare',
    titleKey: 'projects.moduleNav.groups.prepare',
    titleFallback: '研究准备',
    moduleKeys: ['idea', 'references', 'journals']
  },
  {
    key: 'produce',
    titleKey: 'projects.moduleNav.groups.produce',
    titleFallback: '产出工作',
    moduleKeys: ['coding', 'writing', 'report']
  },
  {
    key: 'assets',
    titleKey: 'projects.moduleNav.groups.assets',
    titleFallback: '数据与协作',
    moduleKeys: ['datahub', 'memory', 'authors']
  }
]

const IdeaPage = lazy(() => import('./idea/IdeaPage'))
const CodingPage = lazy(() => import('./coding/CodingPage'))
const WritingPage = lazy(() => import('./writing/WritingPage'))
const ReportPage = lazy(() => import('./report/ReportPage'))
const DataHubPage = lazy(() => import('./datahub/DataHubPage'))
const ProjectMemoryPage = lazy(() => import('./memory/ProjectMemoryPage'))
const ReferencesPage = lazy(() => import('./references/ReferencesPage'))
const AuthorsPage = lazy(() => import('./authors/AuthorsPage'))
const ProjectGitPage = lazy(() => import('./git/ProjectGitPage'))
const JournalsPage = lazy(() => import('./journals/JournalsPage'))
const SkillsPage = lazy(() => import('./skills'))

const persistentModuleDefinitions = [
  { key: 'idea', component: IdeaPage },
  { key: 'coding', component: CodingPage },
  { key: 'writing', component: WritingPage },
  { key: 'report', component: ReportPage },
  { key: 'datahub', component: DataHubPage },
  { key: 'memory', component: ProjectMemoryPage },
  { key: 'references', component: ReferencesPage },
  { key: 'authors', component: AuthorsPage },
  { key: 'git', component: ProjectGitPage },
  { key: 'journals', component: JournalsPage },
  { key: 'skills', component: SkillsPage }
] as const

type PersistentModuleKey = (typeof persistentModuleDefinitions)[number]['key']

function getActivePersistentModule(pathname: string): PersistentModuleKey | null {
  if (
    matchPath({ path: '/project/:id/skills', end: true }, pathname) ||
    matchPath({ path: '/project/:id/skills/*' }, pathname)
  ) {
    return 'skills'
  }

  for (const { key } of persistentModuleDefinitions) {
    if (key === 'skills') {
      continue
    }

    if (matchPath({ path: `/project/:id/${key}`, end: true }, pathname)) {
      return key
    }
  }

  return null
}

const ProjectLayout: FC = () => {
  const { id } = useParams<{ id: string }>()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const outlet = useOutlet()
  const dispatch = useDispatch()
  const { t } = useTranslation()
  const isRouteActive = useRouteActivity()
  const { project } = useProject(id) // Load project context
  const projectId = project?.id
  const projectDataPath = project?.dataPath
  useProjectAutoSave(id) // Auto-save project data to .easyidea/db_backup.json

  useEffect(() => {
    if (!isRouteActive) {
      return
    }

    dispatch(setActiveProject(id))
    return () => {
      dispatch(setActiveProject(undefined))
    }
  }, [dispatch, id, isRouteActive])

  useEffect(() => {
    if (!isRouteActive || !projectId || !projectDataPath) {
      return
    }

    void (async () => {
      await ProjectService.ensureStructure({ dataPath: projectDataPath })
      await ProjectService.ensureGitReady({ id: projectId, dataPath: projectDataPath })
    })().catch(() => {
      // Non-blocking: project pages should still open when scaffolding or Git is unavailable.
    })
  }, [isRouteActive, projectDataPath, projectId])

  const navigationModules = [...modules, ...secondaryModules]
  const activeModule = navigationModules.find((m) => pathname.includes(`/project/${id}/${m.key}`))?.key || 'idea'
  const activePersistentModule = getActivePersistentModule(pathname)
  const hideModuleNav = shouldHideProjectModuleNav(pathname)
  const previousProjectIdRef = useRef(id)
  const [isModuleNavCollapsed, setIsModuleNavCollapsed] = useState<boolean>(() => loadProjectModuleNavCollapsed())
  const [isProjectTourNavLockedOpen, setIsProjectTourNavLockedOpen] = useState(false)
  const [visitedPersistentModules, setVisitedPersistentModules] = useState<PersistentModuleKey[]>(() =>
    activePersistentModule ? [activePersistentModule] : []
  )
  const isModuleNavCollapsedForDisplay = isModuleNavCollapsed && !isProjectTourNavLockedOpen

  useEffect(() => {
    if (previousProjectIdRef.current === id) {
      return
    }

    previousProjectIdRef.current = id
    setVisitedPersistentModules(activePersistentModule ? [activePersistentModule] : [])
  }, [id, activePersistentModule])

  useEffect(() => {
    saveProjectModuleNavCollapsed(isModuleNavCollapsed)
  }, [isModuleNavCollapsed])

  useEffect(() => {
    if (!activePersistentModule) {
      return
    }

    setVisitedPersistentModules((current) =>
      current.includes(activePersistentModule) ? current : [...current, activePersistentModule]
    )
  }, [activePersistentModule])

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }

    const handleTourStart = (event: Event) => {
      const tourId = (event as CustomEvent<TourLifecycleDetail>).detail?.tourId
      if (tourId && PROJECT_TOUR_IDS.has(tourId)) {
        setIsProjectTourNavLockedOpen(true)
      }
    }

    const handleTourEnd = (event: Event) => {
      const tourId = (event as CustomEvent<TourLifecycleDetail>).detail?.tourId
      if (tourId && PROJECT_TOUR_IDS.has(tourId)) {
        setIsProjectTourNavLockedOpen(false)
      }
    }

    window.addEventListener(TOUR_START_EVENT, handleTourStart)
    window.addEventListener(TOUR_END_EVENT, handleTourEnd)

    return () => {
      window.removeEventListener(TOUR_START_EVENT, handleTourStart)
      window.removeEventListener(TOUR_END_EVENT, handleTourEnd)
    }
  }, [])

  const handleModuleClick = (moduleKey: string) => {
    const targetPath = `/project/${id}/${moduleKey}`
    navigateWithNavigationGuard(navigate, targetPath)
  }

  const renderModuleNavItem = (mod: (typeof navigationModules)[number]) => {
    const isActive = activeModule === mod.key
    const label = t(mod.labelKey)
    const description = t(mod.descriptionKey, mod.descriptionFallback)
    const item = (
      <NavItem
        key={mod.key}
        type="button"
        $active={isActive}
        $collapsed={isModuleNavCollapsedForDisplay}
        data-tour={`module-${mod.key}`}
        aria-current={isActive ? 'page' : undefined}
        onClick={() => handleModuleClick(mod.key)}>
        <NavItemIcon $active={isActive}>
          <mod.icon size={18} weight={isActive ? 'fill' : 'regular'} />
        </NavItemIcon>
        {!isModuleNavCollapsedForDisplay && (
          <NavItemText>
            <NavItemTitle $active={isActive}>{label}</NavItemTitle>
            <NavItemDescription $active={isActive}>{description}</NavItemDescription>
          </NavItemText>
        )}
      </NavItem>
    )

    return isModuleNavCollapsedForDisplay ? (
      <Tooltip key={mod.key} title={label} placement="right">
        {item}
      </Tooltip>
    ) : (
      item
    )
  }

  return (
    <Container>
      {!hideModuleNav && (
        <ModuleNav $collapsed={isModuleNavCollapsedForDisplay} data-tour="project-module-nav">
          <ModuleNavInner>
            <ModuleNavTop>
              <ModuleNavHeader $collapsed={isModuleNavCollapsedForDisplay}>
                {!isModuleNavCollapsedForDisplay && (
                  <ModuleNavHeaderText>
                    <ModuleNavTitle>{t('projects.moduleNav.title', '项目模块')}</ModuleNavTitle>
                    <ModuleNavSubtitle>
                      {project?.name || t('projects.moduleNav.subtitle', '按研究流程切换工作区')}
                    </ModuleNavSubtitle>
                  </ModuleNavHeaderText>
                )}
                <Tooltip
                  title={
                    isProjectTourNavLockedOpen
                      ? t('projects.moduleNav.tourLocked', '步骤引导中，导航将保持展开')
                      : isModuleNavCollapsedForDisplay
                        ? t('projects.moduleNav.expand', '展开导航')
                        : t('projects.moduleNav.collapse', '收起导航')
                  }
                  placement={isModuleNavCollapsedForDisplay ? 'right' : 'bottom'}>
                  <ModuleNavToggle
                    type="button"
                    disabled={isProjectTourNavLockedOpen}
                    aria-label={
                      isProjectTourNavLockedOpen
                        ? t('projects.moduleNav.tourLocked', '步骤引导中，导航将保持展开')
                        : isModuleNavCollapsedForDisplay
                          ? t('projects.moduleNav.expand', '展开导航')
                          : t('projects.moduleNav.collapse', '收起导航')
                    }
                    onClick={() => {
                      if (isProjectTourNavLockedOpen) {
                        return
                      }
                      setIsModuleNavCollapsed((current) => !current)
                    }}>
                    {isModuleNavCollapsedForDisplay ? (
                      <CaretRight size={16} weight="bold" />
                    ) : (
                      <CaretLeft size={16} weight="bold" />
                    )}
                  </ModuleNavToggle>
                </Tooltip>
              </ModuleNavHeader>
              <PrimaryNavGroup $collapsed={isModuleNavCollapsedForDisplay}>
                {moduleFlowGroups.map((group) => {
                  const groupModules = group.moduleKeys
                    .map((moduleKey) => modules.find((module) => module.key === moduleKey))
                    .filter((module): module is (typeof modules)[number] => Boolean(module))
                  return (
                    <ModuleFlowGroup key={group.key} $collapsed={isModuleNavCollapsedForDisplay}>
                      {!isModuleNavCollapsedForDisplay && (
                        <ModuleFlowGroupTitle>{t(group.titleKey, group.titleFallback)}</ModuleFlowGroupTitle>
                      )}
                      <ModuleFlowGroupList $collapsed={isModuleNavCollapsedForDisplay}>
                        {groupModules.map((mod) => renderModuleNavItem(mod))}
                      </ModuleFlowGroupList>
                    </ModuleFlowGroup>
                  )
                })}
              </PrimaryNavGroup>
            </ModuleNavTop>
            <ModuleNavBottom>
              <NavDivider />
              <NavGroup $collapsed={isModuleNavCollapsedForDisplay}>
                {secondaryModules.map((mod) => renderModuleNavItem(mod))}
              </NavGroup>
            </ModuleNavBottom>
          </ModuleNavInner>
        </ModuleNav>
      )}
      <PageContent>
        <ContentViewport>
          <PersistentPagesContainer $active={!!activePersistentModule}>
            <Suspense fallback={<PageLoading />}>
              {persistentModuleDefinitions
                .filter(({ key }) => visitedPersistentModules.includes(key))
                .map(({ key, component: Component }) => (
                  <PersistentPagePane key={`${id || 'project'}-${key}`} $active={activePersistentModule === key}>
                    <RouteActivityProvider value={isRouteActive && activePersistentModule === key}>
                      <Component />
                    </RouteActivityProvider>
                  </PersistentPagePane>
                ))}
            </Suspense>
          </PersistentPagesContainer>
          <DetailPageContainer $active={!activePersistentModule}>
            <RouteActivityProvider value={isRouteActive && !activePersistentModule}>
              {!activePersistentModule ? outlet : null}
            </RouteActivityProvider>
          </DetailPageContainer>
        </ContentViewport>
      </PageContent>
    </Container>
  )
}

const ModuleNav = styled.aside<{ $collapsed: boolean }>`
  box-sizing: border-box; display: flex; flex-direction: column;
  width: ${({ $collapsed }) => ($collapsed ? '56px' : '268px')};
  min-width: ${({ $collapsed }) => ($collapsed ? '56px' : '268px')};
  height: 100%;
  padding: ${({ $collapsed }) => ($collapsed ? '10px 7px' : '14px 10px')};
  border-right: 1px solid color-mix(in srgb, var(--color-border) 90%, var(--color-primary) 10%);
  background:
    linear-gradient(
      180deg,
      color-mix(in srgb, var(--color-primary) 3%, var(--color-background)) 0%,
      color-mix(in srgb, var(--color-primary) 1%, var(--color-background)) 34%,
      var(--color-background) 100%
    );
  box-shadow: inset -1px 0 0 color-mix(in srgb, var(--color-primary) 5%, var(--color-border));
  overflow: hidden; transition: width 0.22s ease, min-width 0.22s ease, padding 0.22s ease;
`

const ModuleNavInner = styled.div`
  display: flex; flex: 1; flex-direction: column; justify-content: space-between; gap: 12px; min-height: 0;
`

const ModuleNavTop = styled.div`
  display: flex; flex: 1; flex-direction: column; gap: 12px; min-height: 0;
`

const ModuleNavBottom = styled.div`
  display: flex; flex-shrink: 0; flex-direction: column; gap: 12px;
`

const ModuleNavHeader = styled.div<{ $collapsed: boolean }>`
  display: flex;
  align-items: ${({ $collapsed }) => ($collapsed ? 'center' : 'flex-start')};
  justify-content: ${({ $collapsed }) => ($collapsed ? 'center' : 'space-between')};
  gap: 10px;
`

const ModuleNavHeaderText = styled.div`
  display: flex; flex-direction: column; gap: 3px; min-width: 0;
`

const ModuleNavTitle = styled.div`
  font-size: 14px; font-weight: 800; letter-spacing: 0; color: var(--color-text);
`

const ModuleNavSubtitle = styled.div`
  font-size: 11px; line-height: 1.4; color: var(--color-text-2); white-space: nowrap; overflow: hidden;
  text-overflow: ellipsis;
`

const ModuleNavToggle = styled.button`
  flex-shrink: 0; width: 34px; height: 34px; display: inline-flex; align-items: center;
  justify-content: center;
  border: 1px solid color-mix(in srgb, var(--color-primary) 10%, var(--color-border)); border-radius: 11px;
  background: color-mix(in srgb, var(--color-background-soft) 84%, var(--color-primary-mute) 16%);
  color: var(--color-text-2); cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease, border-color 0.2s ease;

  &:disabled { cursor: not-allowed; opacity: 0.58; }

  &:hover {
    color: var(--color-primary);
    border-color: color-mix(in srgb, var(--color-primary) 30%, var(--color-border));
    background: color-mix(in srgb, var(--color-primary) 10%, var(--color-background));
  }

  &:disabled:hover {
    color: var(--color-text-2);
    border-color: color-mix(in srgb, var(--color-primary) 12%, var(--color-border));
    background: color-mix(in srgb, var(--color-background-soft) 84%, var(--color-primary-mute) 16%);
  }
`

const NavDivider = styled.div`
  width: 100%; height: 1px; background: color-mix(in srgb, var(--color-primary) 12%, var(--color-border));
`

const NavGroup = styled.div<{ $collapsed: boolean }>`
  display: flex; flex-direction: column; align-items: stretch;
  gap: ${({ $collapsed }) => ($collapsed ? '7px' : '8px')};
`

const PrimaryNavGroup = styled(NavGroup)`
  flex: 1; min-height: 0; overflow-x: hidden; overflow-y: auto;
  padding-right: ${({ $collapsed }) => ($collapsed ? '0' : '4px')};
  scrollbar-gutter: stable;
`

const ModuleFlowGroup = styled.div<{ $collapsed: boolean }>`
  display: flex; flex-direction: column;
  gap: ${({ $collapsed }) => ($collapsed ? '7px' : '6px')};
  padding: ${({ $collapsed }) => ($collapsed ? '0' : '0 0 3px')};
`

const ModuleFlowGroupTitle = styled.div`
  padding: 0 8px; color: var(--color-text-3); font-size: 10px; font-weight: 800; line-height: 1.6;
`

const ModuleFlowGroupList = styled.div<{ $collapsed: boolean }>`
  display: flex; flex-direction: column;
  gap: ${({ $collapsed }) => ($collapsed ? '7px' : '7px')};
`

const NavItem = styled.button<{ $active: boolean; $collapsed: boolean }>`
  position: relative; width: 100%;
  min-height: ${({ $collapsed }) => ($collapsed ? '40px' : '56px')};
  display: flex; align-items: center;
  justify-content: ${({ $collapsed }) => ($collapsed ? 'center' : 'flex-start')};
  gap: 10px;
  padding: ${({ $collapsed }) => ($collapsed ? '0' : '9px 10px 9px 12px')};
  border-radius: 13px;
  border: 1px solid
    ${({ $active }) =>
      $active
        ? 'color-mix(in srgb, var(--color-primary) 30%, var(--color-border))'
        : 'color-mix(in srgb, var(--color-border) 42%, transparent)'};
  background: ${({ $active }) =>
    $active ? 'color-mix(in srgb, var(--color-primary) 12%, var(--color-background) 88%)' : 'transparent'};
  text-align: left; cursor: pointer;
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text-2)')};
  overflow: hidden;
  box-shadow: ${({ $active }) =>
    $active
      ? '0 8px 18px color-mix(in srgb, var(--color-primary) 10%, transparent), inset 0 1px 0 color-mix(in srgb, white 44%, transparent)'
      : 'none'};
  transition: background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease, color 0.2s ease, transform 0.2s ease;

  &::before {
    content: ''; position: absolute;
    left: ${({ $collapsed }) => ($collapsed ? '0' : '6px')};
    top: ${({ $collapsed }) => ($collapsed ? '0' : '12px')};
    bottom: ${({ $collapsed }) => ($collapsed ? '0' : '12px')};
    width: ${({ $collapsed }) => ($collapsed ? '0' : '4px')};
    border-radius: 999px;
    background: ${({ $active }) => ($active ? 'var(--color-primary)' : 'transparent')};
    box-shadow: none; transition: background-color 0.2s ease, box-shadow 0.2s ease;
  }

  &:hover {
    border-color: color-mix(in srgb, var(--color-primary) 16%, var(--color-border));
    background: color-mix(in srgb, var(--color-primary) 7%, var(--color-background) 93%);
    box-shadow: 0 6px 16px color-mix(in srgb, var(--color-primary) 6%, transparent);
    transform: translateX(${({ $collapsed }) => ($collapsed ? '0' : '1px')});
  }
`

const NavItemIcon = styled.span<{ $active: boolean }>`
  flex-shrink: 0; width: 32px; height: 32px; display: inline-flex; align-items: center;
  justify-content: center; border-radius: 11px;
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text-2)')};
  border: 1px solid
    ${({ $active }) =>
      $active
        ? 'color-mix(in srgb, var(--color-primary) 28%, var(--color-border))'
        : 'color-mix(in srgb, var(--color-border) 34%, transparent)'};
  background: ${({ $active }) =>
    $active
      ? 'color-mix(in srgb, var(--color-primary) 12%, var(--color-background) 88%)'
      : 'var(--color-background-soft)'};
  box-shadow: none;
`

const NavItemText = styled.span`
  display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0;
`

const NavItemTitle = styled.span<{ $active: boolean }>`
  font-size: 13px;
  font-weight: ${({ $active }) => ($active ? 800 : 700)};
  letter-spacing: 0;
  color: ${({ $active }) => ($active ? 'color-mix(in srgb, var(--color-primary) 88%, var(--color-text))' : 'var(--color-text)')};
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
`

const NavItemDescription = styled.span<{ $active: boolean }>`
  display: block; font-size: 11px; line-height: 1.35;
  color: ${({ $active }) => ($active ? 'color-mix(in srgb, var(--color-primary) 48%, var(--color-text-2))' : 'var(--color-text-2)')};
  opacity: ${({ $active }) => ($active ? 0.94 : 0.72)};
  overflow-wrap: anywhere; white-space: normal;
`

const PageContent = styled.div`
  flex: 1; overflow: hidden; display: flex; flex-direction: column; height: 100%;
`

const ContentViewport = styled.div`
  position: relative; flex: 1; min-width: 0; min-height: 0; overflow: hidden;
`

const PersistentPagesContainer = styled.div<{ $active: boolean }>`
  position: absolute; inset: 0; min-width: 0; min-height: 0;
  display: ${({ $active }) => ($active ? 'block' : 'none')};
  overflow: hidden;
  z-index: ${({ $active }) => ($active ? 1 : 0)};

  > * { width: 100%; height: 100%; min-width: 0; min-height: 0; }
`

const PersistentPagePane = styled.div<{ $active: boolean }>`
  position: absolute; inset: 0; min-width: 0; min-height: 0;
  display: ${({ $active }) => ($active ? 'flex' : 'none')};
  overflow: hidden;
  z-index: ${({ $active }) => ($active ? 1 : 0)};

  > * { flex: 1; min-width: 0; min-height: 0; }
`

const DetailPageContainer = styled.div<{ $active: boolean }>`
  position: absolute; inset: 0; min-width: 0; min-height: 0;
  display: ${({ $active }) => ($active ? 'flex' : 'none')};
  overflow: hidden;
  z-index: ${({ $active }) => ($active ? 1 : 0)};

  > * { flex: 1; min-width: 0; min-height: 0; }
`

const Container = styled.div`
  display: flex; flex: 1; height: 100%; overflow: hidden;
`

export default ProjectLayout
