import { RouteActivityProvider } from '@renderer/context/RouteActivityContext'
import { isJournalSubmissionPath, parseProjectSubTabPath } from '@renderer/pages/project/projectSubTabRoutes'
import RouteViews from '@renderer/routes/RouteViews'
import { useAppSelector } from '@renderer/store'
import type { Tab } from '@renderer/store/tabs'
import { useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import styled from 'styled-components'

function getRoutePathname(path: string): string {
  return path.split(/[?#]/, 1)[0] || path
}

function getLocationKey(pathname: string, search: string): string {
  return `${pathname}${search || ''}`
}

function isHandledByDedicatedTabPool(pathname: string): boolean {
  return isJournalSubmissionPath(pathname) || Boolean(parseProjectSubTabPath(pathname))
}

function shouldKeepTopTabRouteAlive(path: string): boolean {
  const pathname = getRoutePathname(path)
  if (!pathname || pathname === '/' || pathname === '/projects' || pathname.startsWith('/settings')) {
    return false
  }

  return !isHandledByDedicatedTabPool(pathname)
}

export function isCurrentLocationHandledByTopTabRoutePool(locationKey: string, tabs: Tab[]): boolean {
  return tabs.some((tab) => tab.path === locationKey && shouldKeepTopTabRouteAlive(tab.path))
}

const TopTabRoutesPool: React.FC = () => {
  const tabs = useAppSelector((state) => state.tabs.tabs)
  const location = useLocation()
  const locationKey = getLocationKey(location.pathname, location.search)

  const pooledTabs = useMemo(() => tabs.filter((tab) => shouldKeepTopTabRouteAlive(tab.path)), [tabs])

  const activeTab = useMemo(() => pooledTabs.find((tab) => tab.path === locationKey) ?? null, [locationKey, pooledTabs])

  if (pooledTabs.length === 0) {
    return null
  }

  return (
    <PoolContainer $active={Boolean(activeTab)} aria-hidden={!activeTab} data-tab-scroll-guard="top-tab-routes-pool">
      {pooledTabs.map((tab) => {
        const isActive = activeTab?.id === tab.id

        return (
          <RouteFrame key={tab.id} $active={Boolean(isActive)} aria-hidden={!isActive}>
            <RouteActivityProvider value={Boolean(isActive)}>
              <RouteViews location={tab.path} />
            </RouteActivityProvider>
          </RouteFrame>
        )
      })}
    </PoolContainer>
  )
}

const PoolContainer = styled.div<{ $active: boolean }>`
  position: absolute;
  inset: ${({ $active }) => ($active ? '0' : 'auto')};
  left: ${({ $active }) => ($active ? '0' : '-100000px')};
  top: ${({ $active }) => ($active ? '0' : '-100000px')};
  width: ${({ $active }) => ($active ? 'auto' : '0')};
  height: ${({ $active }) => ($active ? 'auto' : '0')};
  z-index: ${({ $active }) => ($active ? 0 : -1)};
  overflow: hidden;
  overflow-anchor: none;
  pointer-events: ${({ $active }) => ($active ? 'auto' : 'none')};
  visibility: ${({ $active }) => ($active ? 'visible' : 'hidden')};
`

const RouteFrame = styled.div<{ $active: boolean }>`
  position: absolute;
  inset: ${({ $active }) => ($active ? '0' : 'auto')};
  left: ${({ $active }) => ($active ? '0' : '-100000px')};
  top: ${({ $active }) => ($active ? '0' : '-100000px')};
  width: ${({ $active }) => ($active ? 'auto' : '0')};
  height: ${({ $active }) => ($active ? 'auto' : '0')};
  display: flex;
  min-width: 0;
  min-height: 0;
  opacity: ${({ $active }) => ($active ? 1 : 0)};
  pointer-events: ${({ $active }) => ($active ? 'auto' : 'none')};
  visibility: ${({ $active }) => ($active ? 'visible' : 'hidden')};
`

export default TopTabRoutesPool
