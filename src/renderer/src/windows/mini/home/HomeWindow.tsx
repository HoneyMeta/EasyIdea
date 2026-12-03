/**
 * Root view of the mini window, which hosts the ResearchClaw chat. The main process either loads the
 * window with `?view=researchclaw` or sends `ResearchClaw_ShowMiniView` once the page is up; until
 * then the window stays an empty, draggable surface. After showing on request it answers
 * `ResearchClaw_MiniViewReady` on the next frame and nudges the layout with two resize events, one
 * frame apart, so the freshly shown window measures itself.
 */
import { isMac } from '@renderer/config/constant'
import { useTheme } from '@renderer/context/ThemeProvider'
import { useSettings } from '@renderer/hooks/useSettings'
import i18n from '@renderer/i18n'
import { ThemeMode } from '@renderer/types'
import { defaultLanguage } from '@shared/config/constant'
import { normalizeLanguage } from '@shared/config/languages'
import { IpcChannel } from '@shared/IpcChannel'
import type { FC } from 'react'
import { useEffect, useState } from 'react'
import styled from 'styled-components'

import ResearchClawMiniView from './ResearchClawMiniView'

const resize = () => window.dispatchEvent(new Event('resize'))
const nextFrame = (run: () => void) => window.requestAnimationFrame(run)

const openedOnResearchClaw = () => new URLSearchParams(window.location.search).get('view') === 'researchclaw'

const HomeWindow: FC = () => {
  const { language, windowStyle } = useSettings()
  const { theme } = useTheme()
  const [shown, setShown] = useState(openedOnResearchClaw)

  useEffect(() => {
    void i18n.changeLanguage(normalizeLanguage(language || navigator.language || defaultLanguage))
  }, [language])

  useEffect(
    () =>
      window.electron.ipcRenderer.on(IpcChannel.ResearchClaw_ShowMiniView, () => {
        setShown(true)
        nextFrame(() => {
          window.electron.ipcRenderer.send(IpcChannel.ResearchClaw_MiniViewReady)
          nextFrame(() => {
            resize()
            nextFrame(resize)
          })
        })
      }),
    []
  )

  // macOS draws its vibrancy behind a transparent light window; everywhere else the theme background
  const seeThrough = isMac && windowStyle === 'transparent' && theme === ThemeMode.light
  const backgroundColor = seeThrough ? 'transparent' : 'var(--color-background)'

  return shown ? (
    <Host style={{ backgroundColor }}>
      <ResearchClawMiniView />
    </Host>
  ) : (
    <DragSurface style={{ backgroundColor }} />
  )
}

const DragSurface = styled.div`
  display: flex; flex: 1; width: 100%; height: 100%; -webkit-app-region: drag;
`

const Host = styled.div`
  display: flex; flex: 1; align-items: stretch; width: 100%; height: 100%; min-width: 0; min-height: 0;
  box-sizing: border-box; overflow: hidden;
`

export default HomeWindow
