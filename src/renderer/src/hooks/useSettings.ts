/**
 * The settings slice as a hook: every stored preference plus setters. Setters of preferences
 * the main process also applies (launch at login, tray, updates, hardware acceleration, title
 * bar) forward the new value to it as well. The setters keep their identity between renders,
 * so effects and memos may list them as dependencies.
 */
import store, { useAppDispatch, useAppSelector } from '@renderer/store'
import type { AssistantIconType, SendMessageShortcut, SettingsState } from '@renderer/store/settings'
import * as actions from '@renderer/store/settings'
import type { SidebarIcon, ThemeMode, TranslateLanguageCode } from '@renderer/types'
import type { UpgradeChannel } from '@shared/config/constant'
import { useMemo } from 'react'

type Dispatch = ReturnType<typeof useAppDispatch>

/** Stores `value` in the settings slice and hands it to the main process. */
const storeAndApply =
  <V>(dispatch: Dispatch, action: (value: V) => any, applyInMain: (value: V) => unknown) =>
  (value: V) => {
    dispatch(action(value))
    applyInMain(value)
  }

/** The setters, made once per store dispatch. */
function settersFor(dispatch: Dispatch) {
  /** Dispatches `action(value)`; for preferences only the renderer uses. */
  const local =
    <V>(action: (value: V) => any) =>
    (value: V) => {
      dispatch(action(value))
    }

  const setLaunchOnBoot = storeAndApply(dispatch, actions.setLaunchOnBoot, (on: boolean) =>
    window.api.setLaunchOnBoot(on)
  )
  const setLaunchToTray = storeAndApply(dispatch, actions.setLaunchToTray, (on: boolean) =>
    window.api.setLaunchToTray(on)
  )
  const showTray = storeAndApply(dispatch, actions.setTray, (on: boolean) => window.api.setTray(on))
  const setTrayOnClose = storeAndApply(dispatch, actions.setTrayOnClose, (on: boolean) => window.api.setTrayOnClose(on))

  return {
    setSendMessageShortcut: local<SendMessageShortcut>(actions.setSendMessageShortcut),
    setInitializationWizardDismissed: local<boolean>(actions.setInitializationWizardDismissed),
    /** Changes whichever of the two launch options is given. */
    setLaunch(onBoot: boolean | undefined, toTray: boolean | undefined = undefined) {
      if (onBoot !== undefined) setLaunchOnBoot(onBoot)
      if (toTray !== undefined) setLaunchToTray(toTray)
    },
    /** Changes whichever of the two tray options is given. */
    setTray(visible: boolean | undefined, closeToTray: boolean | undefined = undefined) {
      if (visible !== undefined) showTray(visible)
      if (closeToTray !== undefined) setTrayOnClose(closeToTray)
    },
    setAutoCheckUpdate: storeAndApply(dispatch, actions.setAutoCheckUpdate, (on: boolean) =>
      window.api.setAutoUpdate(on)
    ),
    setTestPlan: storeAndApply(dispatch, actions.setTestPlan, (on: boolean) => window.api.setTestPlan(on)),
    setTestChannel: storeAndApply(dispatch, actions.setTestChannel, (channel: UpgradeChannel) =>
      window.api.setTestChannel(channel)
    ),
    setTheme: local<ThemeMode>(actions.setTheme),
    setWindowStyle: local<'transparent' | 'opaque'>(actions.setWindowStyle),
    setTargetLanguage: local<TranslateLanguageCode>(actions.setTargetLanguage),
    setTopicPosition: local<'left' | 'right'>(actions.setTopicPosition),
    setPinTopicsToTop: local<boolean>(actions.setPinTopicsToTop),
    updateSidebarIcons: local<{ visible: SidebarIcon[]; disabled: SidebarIcon[] }>(actions.setSidebarIcons),
    updateSidebarVisibleIcons(visible: SidebarIcon[]) {
      dispatch(actions.setSidebarIcons({ visible }))
    },
    updateSidebarDisabledIcons(disabled: SidebarIcon[]) {
      dispatch(actions.setSidebarIcons({ disabled }))
    },
    setAssistantIconType: local<AssistantIconType>(actions.setAssistantIconType),
    setDisableHardwareAcceleration: storeAndApply(dispatch, actions.setDisableHardwareAcceleration, (off: boolean) =>
      window.api.setDisableHardwareAcceleration(off)
    ),
    setUseSystemTitleBar: storeAndApply(dispatch, actions.setUseSystemTitleBar, (on: boolean) =>
      window.api.setUseSystemTitleBar(on)
    )
  }
}

export function useSettings() {
  const settings = useAppSelector((root) => root.settings)
  const dispatch = useAppDispatch()
  const setters = useMemo(() => settersFor(dispatch), [dispatch])
  return { ...settings, ...setters }
}

/** One stored preference, read outside React. */
export const getStoreSetting = <K extends keyof SettingsState>(key: K): SettingsState[K] =>
  store.getState().settings[key]

export const useNavbarPosition = () => {
  const position = useAppSelector((root) => root.settings.navbarPosition)
  const dispatch = useAppDispatch()
  return {
    navbarPosition: position,
    isLeftNavbar: position === 'left',
    isTopNavbar: position === 'top',
    setNavbarPosition: (next: 'left' | 'top') => dispatch(actions.setNavbarPosition(next))
  }
}
