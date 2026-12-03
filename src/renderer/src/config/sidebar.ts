import type { SidebarIcon } from '@renderer/types'

/**
 * 默认显示的侧边栏图标
 * 这些图标会在侧边栏中默认显示
 */
export const DEFAULT_SIDEBAR_ICONS: SidebarIcon[] = ['projects', 'mcp', 'openclaw', 'git']

/**
 * Persisted sidebar lists can still contain icons of removed features (paintings, mini apps, …).
 */
export const isSidebarIcon = (icon: unknown): icon is SidebarIcon =>
  typeof icon === 'string' && (DEFAULT_SIDEBAR_ICONS as string[]).includes(icon)
