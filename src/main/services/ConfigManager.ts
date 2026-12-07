import type { UpgradeChannel } from '@shared/config/constant'
import { defaultLanguage, ZOOM_SHORTCUTS } from '@shared/config/constant'
import type { StartupLanguagePreference } from '@shared/config/languages'
import { normalizeLanguage, resolveSystemLanguage } from '@shared/config/languages'
import type { LanguageVarious, Shortcut } from '@types'
import { ThemeMode } from '@types'
import { app } from 'electron'
import Store from 'electron-store'
import { v4 as uuidv4 } from 'uuid'

/**
 * Keys of the main-process settings file (electron-store's config.json in userData).
 * The string values are stored on disk: never rename them.
 */
export enum ConfigKeys {
  Language = 'language',
  Theme = 'theme',
  LaunchToTray = 'launchToTray',
  Tray = 'tray',
  TrayOnClose = 'trayOnClose',
  ZoomFactor = 'ZoomFactor',
  Shortcuts = 'shortcuts',
  AutoUpdate = 'autoUpdate',
  TestPlan = 'testPlan',
  TestChannel = 'testChannel',
  EnableDataCollection = 'enableDataCollection',
  DisableHardwareAcceleration = 'disableHardwareAcceleration',
  UseSystemTitleBar = 'useSystemTitleBar',
  Proxy = 'proxy',
  /** Written by older versions (it only gated tracing, which is gone); nothing reads it now. */
  EnableDeveloperMode = 'enableDeveloperMode',
  ClientId = 'clientId',
  GitBashPath = 'gitBashPath',
  /** 'manual' | 'auto' | null */
  GitBashPathSource = 'gitBashPathSource',
  GitPath = 'gitPath',
  /** 'manual' | 'auto' | null */
  GitPathSource = 'gitPathSource',
  GitIgnoreTemplate = 'gitIgnoreTemplate',
  /** The folder the screenshot save dialog last saved into. */
  ScreenshotSaveFolder = 'screenshotSaveFolder',
  /** macOS: EasyIdea has asked for the Screen Recording permission once. */
  ScreenshotAccessRequested = 'screenshotAccessRequested'
}

/** On/off settings and the value they have until the user changes them. */
const FLAG_DEFAULTS = {
  [ConfigKeys.LaunchToTray]: false,
  [ConfigKeys.Tray]: true, // show the tray icon
  [ConfigKeys.TrayOnClose]: true, // closing the main window hides it to the tray
  [ConfigKeys.AutoUpdate]: true,
  [ConfigKeys.TestPlan]: false,
  [ConfigKeys.EnableDataCollection]: false,
  [ConfigKeys.DisableHardwareAcceleration]: false,
  [ConfigKeys.UseSystemTitleBar]: false
} as const

type FlagKey = keyof typeof FLAG_DEFAULTS
type Listener = (newValue: any) => void

// Settings other services react to are written with notification (see subscribe()).
const NOTIFY = true

/**
 * Typed access to the persisted main-process settings, plus change notification for the few
 * settings other services react to (language, tray, zoom, shortcuts).
 */
export class ConfigManager {
  private readonly store = new Store()
  private readonly listeners = new Map<string, Listener[]>()

  // --- raw access -----------------------------------------------------------------------------

  get<T>(key: string, defaultValue?: T): T {
    return this.read(key, defaultValue)
  }

  /** Writes a value; with `isNotify` the key's subscribers are called afterwards. */
  set(key: string, value: unknown, isNotify: boolean = false): void {
    this.write(key, value, isNotify)
  }

  setAndNotify(key: string, value: unknown): void {
    this.write(key, value, NOTIFY)
  }

  subscribe<T>(key: string, callback: (newValue: T) => void): void {
    this.listeners.set(key, [...(this.listeners.get(key) ?? []), callback])
  }

  unsubscribe<T>(key: string, callback: (newValue: T) => void): void {
    const current = this.listeners.get(key)
    if (current)
      this.listeners.set(
        key,
        current.filter((listener) => listener !== callback)
      )
  }

  private read<T>(key: string, fallback?: T): T {
    return this.store.get(key, fallback) as T
  }

  private write(key: string, value: unknown, notify = false): void {
    this.store.set(key, value)
    if (!notify) return
    for (const listener of this.listeners.get(key) ?? []) listener(value)
  }

  private flag(key: FlagKey) {
    return Boolean(this.read(key, FLAG_DEFAULTS[key]))
  }

  // --- language -------------------------------------------------------------------------------

  /** The language the user chose, or the system language while they have not chosen one. */
  getLanguage() {
    return this.getStartupLanguagePreference().language
  }

  getStartupLanguagePreference(): StartupLanguagePreference {
    if (this.store.has(ConfigKeys.Language)) {
      return { language: normalizeLanguage(this.read(ConfigKeys.Language, defaultLanguage)), source: 'config' }
    }
    const preferred = typeof app.getPreferredSystemLanguages === 'function' ? app.getPreferredSystemLanguages() : []
    const language = resolveSystemLanguage({
      locale: app.getLocale(),
      preferredLanguages: preferred,
      // macOS orders the preferred-language list the way the user set it; elsewhere the locale wins
      preferPreferredLanguagesFirst: process.platform === 'darwin'
    })
    return { language, source: 'system' }
  }

  setLanguage(language: LanguageVarious) {
    this.write(ConfigKeys.Language, normalizeLanguage(language), NOTIFY)
  }

  // --- appearance and window behaviour ---------------------------------------------------------

  getTheme() {
    return this.read<ThemeMode>(ConfigKeys.Theme, ThemeMode.system)
  }

  setTheme(mode: ThemeMode) {
    this.write(ConfigKeys.Theme, mode)
  }

  getZoomFactor() {
    return this.read<number>(ConfigKeys.ZoomFactor, 1)
  }

  setZoomFactor(zoom: number) {
    this.write(ConfigKeys.ZoomFactor, zoom, NOTIFY)
  }

  getLaunchToTray() {
    return this.flag(ConfigKeys.LaunchToTray)
  }

  setLaunchToTray(on: boolean) {
    this.write(ConfigKeys.LaunchToTray, on)
  }

  getTray() {
    return this.flag(ConfigKeys.Tray)
  }

  setTray(on: boolean) {
    this.write(ConfigKeys.Tray, on, NOTIFY)
  }

  getTrayOnClose() {
    return this.flag(ConfigKeys.TrayOnClose)
  }

  setTrayOnClose(on: boolean) {
    this.write(ConfigKeys.TrayOnClose, on)
  }

  getUseSystemTitleBar() {
    return this.flag(ConfigKeys.UseSystemTitleBar)
  }

  setUseSystemTitleBar(on: boolean) {
    this.write(ConfigKeys.UseSystemTitleBar, on)
  }

  getDisableHardwareAcceleration() {
    return this.flag(ConfigKeys.DisableHardwareAcceleration)
  }

  setDisableHardwareAcceleration(on: boolean) {
    this.write(ConfigKeys.DisableHardwareAcceleration, on)
  }

  // --- shortcuts ------------------------------------------------------------------------------

  getShortcuts(): Shortcut[] | [] {
    return this.read<Shortcut[]>(ConfigKeys.Shortcuts, ZOOM_SHORTCUTS)
  }

  /** Stores one shortcut, replacing the entry with the same key (the others stay as they are). */
  saveShortcut(shortcut: Shortcut): void {
    const current = this.getShortcuts()
    const list = Array.isArray(current) ? current : []
    const at = list.findIndex((entry) => entry.key === shortcut.key)
    const next = at === -1 ? [...list, shortcut] : list.map((entry, index) => (index === at ? shortcut : entry))
    this.write(ConfigKeys.Shortcuts, next)
  }

  // --- updates --------------------------------------------------------------------------------

  getAutoUpdate() {
    return this.flag(ConfigKeys.AutoUpdate)
  }

  setAutoUpdate(on: boolean) {
    this.write(ConfigKeys.AutoUpdate, on)
  }

  getTestPlan() {
    return this.flag(ConfigKeys.TestPlan)
  }

  setTestPlan(on: boolean) {
    this.write(ConfigKeys.TestPlan, on)
  }

  getTestChannel() {
    return this.read<UpgradeChannel>(ConfigKeys.TestChannel)
  }

  setTestChannel(channel: UpgradeChannel) {
    this.write(ConfigKeys.TestChannel, channel)
  }

  // --- privacy and diagnostics ------------------------------------------------------------------

  getEnableDataCollection() {
    return this.flag(ConfigKeys.EnableDataCollection)
  }

  setEnableDataCollection(on: boolean) {
    this.write(ConfigKeys.EnableDataCollection, on)
  }

  /** A random id for this install, created the first time it is asked for. */
  getClientId() {
    const known = this.read<string>(ConfigKeys.ClientId)
    if (known) return known
    const created = uuidv4()
    this.write(ConfigKeys.ClientId, created)
    return created
  }
}

/** The process-wide settings instance. */
export const configManager: ConfigManager = new ConfigManager()
