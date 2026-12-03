/**
 * The layer above the app where popups (`XxxPopup.show()`) are mounted, by id: showing an id that
 * is already up does nothing, and a click on a popup's backdrop closes the topmost one. The host
 * also installs the window.modal and window.toast globals and runs the app's start-up hook.
 */
import { useAppInit } from '@renderer/hooks/useAppInit'
import { useShortcuts } from '@renderer/hooks/useShortcuts'
import { App as AntdApp } from 'antd'
import type { FC, ReactNode } from 'react'
import { useEffect, useState } from 'react'
import styled from 'styled-components'

import { getToastUtilities, initMessageApi } from './toast'

type Shown = FC | ReactNode
type Layer = { id: string; element: Shown }
type Host = { show: (element: Shown, id: string) => void; hide: (id: string) => void; pop: () => void }

/** The mounted host: the most recently rendered one. */
let host: Host | null = null

export const TopView = {
  show: (element: Shown, id: string) => host?.show(element, id),
  hide: (id: string) => host?.hide(id),
  pop: () => host?.pop()
}

function useLayers(): [Layer[], Host] {
  const [layers, setLayers] = useState<Layer[]>([])
  const [controls] = useState<Host>(() => ({
    show: (element, id) => setLayers((now) => (now.some((layer) => layer.id === id) ? now : [...now, { id, element }])),
    hide: (id) => setLayers((now) => now.filter((layer) => layer.id !== id)),
    pop: () => setLayers((now) => now.slice(0, -1))
  }))
  return [layers, controls]
}

export default function TopViewContainer({ children }: { children?: ReactNode }) {
  const [layers, controls] = useLayers()
  host = controls

  const { message, modal } = AntdApp.useApp()
  useEffect(() => {
    window.modal = modal
    initMessageApi(message)
    window.toast = getToastUtilities()
  }, [message, modal])

  useAppInit()

  // a bare Escape leaves full screen, when that shortcut is switched on
  const leavesFullScreen = useShortcuts().shortcuts.find((shortcut) => shortcut.key === 'exit_fullscreen')?.enabled
  useEffect(() => {
    if (!leavesFullScreen) return
    const onKeyDown = (event: KeyboardEvent) => {
      const modified = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      if (event.key === 'Escape' && !modified) window.api.setFullScreen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [leavesFullScreen])

  return (
    <>
      {children}
      {layers.map(({ id, element: Element }) => (
        <Layer key={`TOPVIEW_${id}`} className="topview-fullscreen-container">
          <Backdrop onClick={controls.pop} />
          {typeof Element === 'function' ? <Element /> : Element}
        </Layer>
      ))}
    </>
  )
}

const Layer = styled.div`
  position: absolute; flex: 1; width: 100%; height: 100%; box-sizing: border-box;
`

const Backdrop = styled.div`
  position: absolute; width: 100%; height: 100%;
`
