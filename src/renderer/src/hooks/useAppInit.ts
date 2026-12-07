import { loggerService } from '@logger'
import { isMac } from '@renderer/config/constant'
import { isLocalAi } from '@renderer/config/env'
import { useTheme } from '@renderer/context/ThemeProvider'
import db from '@renderer/databases'
import i18n, { setDayjsLocale } from '@renderer/i18n'
import {
  getStartupLanguagePreference,
  getStoredLanguagePreference,
  resolvePreferredAppLanguage
} from '@renderer/i18n/languagePreference'
import { easyIdeaDomainMcpRendererService } from '@renderer/services/EasyIdeaDomainMcpRendererService'
import { type AppDispatch, handleSaveData, useAppDispatch, useAppSelector } from '@renderer/store'
import { setAvatar, setFilesPath, setResourcesPath, setUpdateState } from '@renderer/store/runtime'
import { setLanguage } from '@renderer/store/settings'
import { checkDataLimit, delay } from '@renderer/utils'
import { defaultLanguage } from '@shared/config/constant'
import { IpcChannel } from '@shared/IpcChannel'
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect } from 'react'

import { useDefaultModel } from './useAssistant'
import useFullScreenNotice from './useFullScreenNotice'
import { useScreenshotBridge } from './useScreenshotBridge'
import { useSettings } from './useSettings'
import { useSignIn } from './useSignIn'
import useUpdateHandler from './useUpdateHandler'

const log = loggerService.withContext('useAppInit')

const UPDATE_CHECK_EVERY_MS = 4 * 60 * 60 * 1000
const FIRST_UPDATE_CHECK_AFTER_S = 2
const CUSTOM_CSS_ID = 'user-defined-custom-css'

type Settings = ReturnType<typeof useSettings>

/** Start-up work of the main window; mounted once, from TopView. */
export function useAppInit() {
  const dispatch = useAppDispatch()
  const settings = useSettings()

  useUpdateHandler()
  useFullScreenNotice()
  useFirstPaint()
  useRuntimeInfo(dispatch)
  useAutoUpdateCheck(settings.autoCheckUpdate, dispatch)
  useProxy(settings)
  useLanguage(settings.language, dispatch)
  useWindowLook(settings)
  useLocalAiModels()
  useSignIn()
  useFloatingBubble()
  useScreenshotBridge()
}

/** Removes the boot spinner and starts what only needs to run once. */
function useFirstPaint() {
  useEffect(() => {
    document.getElementById('spinner')?.remove()
    // eslint-disable-next-line no-restricted-syntax
    console.timeEnd('init')
    easyIdeaDomainMcpRendererService.initialize()
    checkDataLimit()
    // the main process asks for a final save before quitting or restarting
    return window.electron.ipcRenderer.on(IpcChannel.App_SaveData, () => handleSaveData())
  }, [])
}

/** Avatar from the database and the app's folders from the main process. */
function useRuntimeInfo(dispatch: AppDispatch) {
  const avatar = useLiveQuery(() => db.settings.get('image://avatar'))?.value

  useEffect(() => {
    if (avatar) dispatch(setAvatar(avatar))
  }, [avatar, dispatch])

  useEffect(() => {
    void window.api.getAppInfo().then(({ filesPath, resourcesPath }) => {
      dispatch(setFilesPath(filesPath))
      dispatch(setResourcesPath(resourcesPath))
    })
  }, [dispatch])
}

/** Asks the updater for a new version and starts downloading it in the background. */
async function checkAndDownload(dispatch: AppDispatch) {
  const { updateInfo: found } = await window.api.checkForUpdate()
  dispatch(setUpdateState({ info: found }))
  if (!found) return
  await window.api
    .downloadUpdate()
    .catch((error) => log.warn('Failed to start background update download after auto-check', error as Error))
}

/** In packaged builds with auto-update on: checks shortly after start and every four hours. */
function useAutoUpdateCheck(enabledInSettings: boolean, dispatch: AppDispatch) {
  useEffect(() => {
    const allowed = async () => enabledInSettings && (await window.api.getAppInfo()).isPackaged
    const periodic = async () => {
      if (await allowed()) await checkAndDownload(dispatch)
    }

    void (async () => {
      if (!(await allowed())) return
      await delay(FIRST_UPDATE_CHECK_AFTER_S)
      await periodic()
    })()
    const timer = setInterval(periodic, UPDATE_CHECK_EVERY_MS)
    return () => clearInterval(timer)
  }, [enabledInSettings, dispatch])
}

/** Hands the proxy setting to the main process: system, a custom URL with bypass rules, or none. */
function useProxy({ proxyMode, proxyUrl, proxyBypassRules }: Settings) {
  useEffect(() => {
    if (proxyMode === 'system') window.api.setProxy('system', undefined)
    else if (proxyMode !== 'custom') window.api.setProxy('', undefined)
    else if (proxyUrl) window.api.setProxy(proxyUrl, proxyBypassRules)
  }, [proxyMode, proxyUrl, proxyBypassRules])
}

/**
 * Keeps the UI language in line with the user's preference: stores the preferred language
 * while the user has not picked one, and switches i18next and dayjs to it.
 */
function useLanguage(language: Settings['language'], dispatch: AppDispatch) {
  const startup = getStartupLanguagePreference()

  useEffect(() => {
    const preferred = resolvePreferredAppLanguage({ startupLanguagePreference: startup })
    if (!getStoredLanguagePreference() && language !== preferred) dispatch(setLanguage(preferred))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dispatch, language, startup?.language, startup?.source])

  useEffect(() => {
    const active = resolvePreferredAppLanguage({
      navigatorLanguage: navigator.language || defaultLanguage,
      startupLanguagePreference: startup
    })
    void i18n.changeLanguage(active)
    setDayjsLocale(active)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, startup?.language, startup?.source])
}

/** Window background (translucent on macOS when chosen) and the user's custom CSS. */
function useWindowLook({ windowStyle, customCss }: Settings) {
  // re-applied when the theme changes, since the variables behind it do
  const mode = useTheme().theme

  useEffect(() => {
    const translucent = isMac && windowStyle === 'transparent'
    window.root.style.background = translucent ? 'var(--navbar-background-mac)' : 'var(--navbar-background)'
  }, [windowStyle, mode])

  useEffect(() => {
    document.getElementById(CUSTOM_CSS_ID)?.remove()
    if (customCss) {
      document.head.appendChild(
        Object.assign(document.createElement('style'), { id: CUSTOM_CSS_ID, textContent: customCss })
      )
    }
  }, [customCss])
}

/** Builds with an integrated local model use it for chat, quick tasks and translation. */
function useLocalAiModels() {
  const defaults = useDefaultModel()

  useEffect(() => {
    if (!isLocalAi) return
    const integrated = JSON.parse(import.meta.env.VITE_RENDERER_INTEGRATED_MODEL)
    for (const assign of [defaults.setDefaultModel, defaults.setQuickModel, defaults.setTranslateModel])
      assign(integrated)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

/** Shows or hides the ResearchClaw floating bubble as set. */
function useFloatingBubble() {
  const enabled = useAppSelector((state) => state.researchClaw.floatingBubbleEnabled)

  useEffect(() => {
    const bubble = window.api.researchClaw
    void bubble.setFloatingBubbleEnabled(enabled)
    void (enabled ? bubble.showFloatingBubble() : bubble.hideFloatingBubble())
  }, [enabled])
}
