/**
 * TerminalPanel - 集成终端面板
 * 使用 xterm.js + node-pty，类似 VS Code 终端
 * 支持多标签、真正的 PTY 交互
 */
import '@xterm/xterm/css/xterm.css'

import { Plus, Terminal, Trash, X } from '@phosphor-icons/react'
import type { CodingTerminalAdapter } from '@renderer/services/CodingWorkspaceGateway'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { Terminal as XTerm } from '@xterm/xterm'
import { Tooltip } from 'antd'
import type { TFunction } from 'i18next'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import { v4 as uuid } from 'uuid'

interface TerminalTab {
  id: string
  label: string
  alive: boolean
  xterm: XTerm
  fitAddon: FitAddon
}

interface ExistingTerminalSession {
  id: string
  cwd: string
  shell: string
  pid: number
  createdAt: string
}

interface TerminalPanelProps {
  cwd: string
  onClose?: () => void
  visible?: boolean
  preferredTerminalId?: string
  preferredTerminalVersion?: number
  autoCreateDefault?: boolean
  terminalAdapter?: CodingTerminalAdapter
}

function buildTerminalLabel(t: TFunction, id: string, index: number): string {
  if (id.startsWith('plan-')) {
    return t('moduleChat.terminal.label.ai')
  }
  if (id.startsWith('coding-runner-')) {
    return t('moduleChat.terminal.label.codeRunner')
  }
  return t('moduleChat.terminal.label.terminal', { num: index })
}

function isUserVisibleTerminalSession(session: ExistingTerminalSession): boolean {
  return !session.id.startsWith('coding-env-doctor-')
}

/** 获取当前 CSS 变量的计算值 */
function getCssVar(name: string, fallback: string): string {
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return val || fallback
}

/** 根据当前主题构建 xterm 主题对象 */
function buildXtermTheme(): Record<string, string> {
  return {
    background: getCssVar('--color-background', '#ffffff'),
    foreground: getCssVar('--color-text', '#1e1e1e'),
    cursor: getCssVar('--color-text', '#1e1e1e'),
    cursorAccent: getCssVar('--color-background', '#ffffff'),
    selectionBackground: getCssVar('--color-primary-bg', 'rgba(0,120,212,0.2)'),
    black: '#000000',
    red: '#cd3131',
    green: '#00bc00',
    yellow: '#949800',
    blue: '#0451a5',
    magenta: '#bc05bc',
    cyan: '#0598bc',
    white: '#555555',
    brightBlack: '#666666',
    brightRed: '#cd3131',
    brightGreen: '#14ce14',
    brightYellow: '#b5ba00',
    brightBlue: '#0451a5',
    brightMagenta: '#bc05bc',
    brightCyan: '#0598bc',
    brightWhite: '#a5a5a5'
  }
}

const TerminalPanel: React.FC<TerminalPanelProps> = ({
  cwd,
  onClose,
  visible = true,
  preferredTerminalId,
  preferredTerminalVersion = 0,
  autoCreateDefault = true,
  terminalAdapter
}) => {
  const { t } = useTranslation()
  const resolvedTerminalAdapter = terminalAdapter || (window.api.terminal as unknown as CodingTerminalAdapter)
  const [tabs, setTabs] = useState<TerminalTab[]>([])
  const [activeTabId, setActiveTabId] = useState<string | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const termContainerRef = useRef<HTMLDivElement>(null)
  const tabsRef = useRef<TerminalTab[]>([])
  const cleanupRef = useRef<Array<() => void>>([])
  const hydratedHistoryRef = useRef<Set<string>>(new Set())
  const hasInitializedRef = useRef(false)

  // 保持 ref 同步
  useEffect(() => {
    tabsRef.current = tabs
  }, [tabs])

  // 注册全局 IPC 监听
  useEffect(() => {
    const disposeOutput = resolvedTerminalAdapter.onOutput(({ id, data }) => {
      const tab = tabsRef.current.find((t) => t.id === id)
      if (tab) {
        tab.xterm.write(data)
      }
    })

    const disposeExit = resolvedTerminalAdapter.onExit(({ id }) => {
      const tab = tabsRef.current.find((t) => t.id === id)
      if (tab) {
        tab.xterm.write(`\r\n[${t('moduleChat.terminal.processExited')}]\r\n`)
      }
      setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, alive: false } : t)))
    })

    cleanupRef.current.push(disposeOutput, disposeExit)

    return () => {
      cleanupRef.current.forEach((fn) => fn())
      cleanupRef.current = []
    }
  }, [resolvedTerminalAdapter, t])

  // 创建 xterm 实例
  const createXtermInstance = useCallback(() => {
    const theme = buildXtermTheme()
    const xterm = new XTerm({
      fontSize: 13,
      fontFamily: "'Cascadia Code', 'Fira Code', 'Consolas', 'Courier New', monospace",
      theme,
      cursorBlink: true,
      cursorStyle: 'bar',
      allowTransparency: true,
      scrollback: 5000,
      convertEol: false
    })
    const fitAddon = new FitAddon()
    xterm.loadAddon(fitAddon)
    return { xterm, fitAddon }
  }, [])

  const createTabFromSession = useCallback(
    (session: ExistingTerminalSession, index: number): TerminalTab => {
      const { xterm, fitAddon } = createXtermInstance()
      xterm.onData((data: string) => {
        resolvedTerminalAdapter.write(session.id, data)
      })
      return {
        id: session.id,
        label: buildTerminalLabel(t, session.id, index),
        alive: true,
        xterm,
        fitAddon
      }
    },
    [createXtermInstance, resolvedTerminalAdapter, t]
  )

  // 将 xterm 挂载到 DOM
  const mountXterm = useCallback(
    (tab: TerminalTab) => {
      if (!termContainerRef.current) return

      // 隐藏所有已有的 xterm 容器
      const children = termContainerRef.current.children
      for (let i = 0; i < children.length; i++) {
        ;(children[i] as HTMLElement).style.display = 'none'
      }

      // 查找或创建此 tab 的容器
      let el = termContainerRef.current.querySelector(`[data-term-id="${tab.id}"]`) as HTMLElement
      if (!el) {
        el = document.createElement('div')
        el.setAttribute('data-term-id', tab.id)
        el.style.width = '100%'
        el.style.height = '100%'
        termContainerRef.current.appendChild(el)
        tab.xterm.open(el)
        // 尝试加载 WebGL 加速
        try {
          tab.xterm.loadAddon(new WebglAddon())
        } catch {
          // WebGL 不可用，回退到 canvas
        }

        if (!hydratedHistoryRef.current.has(tab.id)) {
          hydratedHistoryRef.current.add(tab.id)
          void resolvedTerminalAdapter.readBufferClean(tab.id, 20000).then((history) => {
            if (history) {
              tab.xterm.write(history.replace(/\n/g, '\r\n'))
            }
          })
        }
      }
      el.style.display = 'block'

      // fit 到容器大小
      setTimeout(() => {
        try {
          tab.fitAddon.fit()
          const dims = tab.fitAddon.proposeDimensions()
          if (dims) {
            resolvedTerminalAdapter.resize(tab.id, dims.cols, dims.rows)
          }
        } catch {
          // ignore
        }
      }, 50)
    },
    [resolvedTerminalAdapter]
  )

  // 创建新终端
  const handleNewTerminal = useCallback(async () => {
    const id = `term-${uuid().slice(0, 8)}`
    const tabIndex = tabsRef.current.length + 1
    try {
      await resolvedTerminalAdapter.create({ id, cwd })
      const newTab = createTabFromSession(
        {
          id,
          cwd,
          shell: '',
          pid: 0,
          createdAt: new Date().toISOString()
        },
        tabIndex
      )
      setTabs((prev) => [...prev, newTab])
      setActiveTabId(id)

      // 延迟挂载，等 DOM 更新
      setTimeout(() => mountXterm(newTab), 30)
    } catch (err) {
      console.error('Failed to create terminal:', err)
    }
  }, [createTabFromSession, cwd, mountXterm, resolvedTerminalAdapter])

  const syncPreferredTerminal = useCallback(
    async (options?: { forceActive?: boolean }): Promise<boolean> => {
      if (!preferredTerminalId) {
        return false
      }

      const existing = (await resolvedTerminalAdapter.list()) as ExistingTerminalSession[]
      const preferred = existing.find((session) => session.id === preferredTerminalId)
      if (!preferred) {
        return false
      }

      const existingTab = tabsRef.current.find((tab) => tab.id === preferredTerminalId)
      if (existingTab) {
        if (options?.forceActive) {
          setActiveTabId(preferredTerminalId)
        }
        return true
      }

      const nextTab = createTabFromSession(preferred, tabsRef.current.length + 1)
      setTabs((prev) => [...prev, nextTab])
      if (options?.forceActive !== false) {
        setActiveTabId(preferredTerminalId)
      }
      setTimeout(() => mountXterm(nextTab), 30)
      return true
    },
    [createTabFromSession, mountXterm, preferredTerminalId, resolvedTerminalAdapter]
  )

  // 首次展示时初始化终端列表，避免隐藏状态下提前创建默认终端
  useEffect(() => {
    if (!visible || hasInitializedRef.current) {
      return
    }

    hasInitializedRef.current = true

    ;(async () => {
      try {
        if (await syncPreferredTerminal({ forceActive: true })) {
          return
        }

        const existing = ((await resolvedTerminalAdapter.list()) as ExistingTerminalSession[]).filter(
          isUserVisibleTerminalSession
        )
        if (existing && existing.length > 0) {
          const newTabs: TerminalTab[] = existing.map((t, i) => createTabFromSession(t, i + 1))
          setTabs(newTabs)
          const preferredTab = preferredTerminalId ? newTabs.find((tab) => tab.id === preferredTerminalId) : null
          const initialTab = preferredTab || newTabs[0]
          setActiveTabId(initialTab.id)
          if (visible) {
            setTimeout(() => mountXterm(initialTab), 30)
          }
          return
        }
      } catch {
        /* ignore */
      }
      if (!autoCreateDefault) {
        setTimeout(() => {
          void syncPreferredTerminal({ forceActive: true })
        }, 150)
        return
      }
      handleNewTerminal()
    })()
  }, [
    autoCreateDefault,
    createTabFromSession,
    handleNewTerminal,
    mountXterm,
    preferredTerminalId,
    resolvedTerminalAdapter,
    syncPreferredTerminal,
    visible
  ])

  useEffect(() => {
    if (!visible) {
      return
    }
    void syncPreferredTerminal({ forceActive: true })
  }, [preferredTerminalId, preferredTerminalVersion, syncPreferredTerminal, visible])

  // 终端面板显示或切换 tab 时挂载对应 xterm
  useEffect(() => {
    if (!visible || !activeTabId) return
    const tab = tabsRef.current.find((t) => t.id === activeTabId)
    if (tab) {
      mountXterm(tab)
      setTimeout(() => tab.xterm.focus(), 50)
    }
  }, [activeTabId, mountXterm, visible])

  // 窗口 resize 时 fit
  useEffect(() => {
    const handleResize = () => {
      const tab = tabsRef.current.find((t) => t.id === activeTabId)
      if (tab) {
        try {
          tab.fitAddon.fit()
          const dims = tab.fitAddon.proposeDimensions()
          if (dims) {
            resolvedTerminalAdapter.resize(tab.id, dims.cols, dims.rows)
          }
        } catch {
          // ignore
        }
      }
    }
    const observer = new ResizeObserver(handleResize)
    if (termContainerRef.current) {
      observer.observe(termContainerRef.current)
    }
    return () => observer.disconnect()
  }, [activeTabId, resolvedTerminalAdapter])

  // 关闭终端标签
  const handleCloseTab = useCallback(
    async (id: string) => {
      await resolvedTerminalAdapter.kill(id)
      hydratedHistoryRef.current.delete(id)
      const tab = tabsRef.current.find((t) => t.id === id)
      if (tab) {
        tab.xterm.dispose()
        // 移除 DOM 容器
        const el = termContainerRef.current?.querySelector(`[data-term-id="${id}"]`)
        el?.remove()
      }
      setTabs((prev) => {
        const next = prev.filter((t) => t.id !== id)
        if (activeTabId === id) {
          setActiveTabId(next.length > 0 ? next[next.length - 1].id : null)
        }
        return next
      })
    },
    [activeTabId, resolvedTerminalAdapter]
  )

  return (
    <Container ref={containerRef}>
      <TabBar>
        <TabList>
          {tabs.map((tab) => (
            <Tab key={tab.id} $active={tab.id === activeTabId} onClick={() => setActiveTabId(tab.id)}>
              <Terminal size={14} />
              <TabLabel>{tab.label}</TabLabel>
              {!tab.alive && <DeadDot />}
              <TabCloseBtn
                onClick={(e) => {
                  e.stopPropagation()
                  handleCloseTab(tab.id)
                }}>
                <X size={14} />
              </TabCloseBtn>
            </Tab>
          ))}
          <Tooltip title={t('moduleChat.terminal.newTerminal')}>
            <NewTabBtn onClick={handleNewTerminal}>
              <Plus size={14} />
            </NewTabBtn>
          </Tooltip>
        </TabList>
        <TabBarRight>
          {activeTabId && (
            <Tooltip title={t('moduleChat.terminal.closeTerminal')}>
              <TabBarBtn
                onClick={() => {
                  if (activeTabId) handleCloseTab(activeTabId)
                }}>
                <Trash size={14} />
              </TabBarBtn>
            </Tooltip>
          )}
          {onClose && (
            <Tooltip title={t('moduleChat.terminal.hidePanel')}>
              <TabBarBtn onClick={onClose}>
                <X size={14} />
              </TabBarBtn>
            </Tooltip>
          )}
        </TabBarRight>
      </TabBar>
      <TermArea ref={termContainerRef} />
    </Container>
  )
}

// ---- Styled Components ----

const Container = styled.div`
  display: flex; flex-direction: column; height: 100%; background: var(--color-background);
`

const TabBar = styled.div`
  display: flex; align-items: center; justify-content: space-between;
  background: var(--color-background-soft); border-bottom: 1px solid var(--color-border); flex-shrink: 0;
  height: 40px; padding: 0 8px;
`

const TabList = styled.div`
  display: flex; align-items: center; gap: 2px; overflow-x: auto; flex: 1;
  &::-webkit-scrollbar { height: 0; }
`

const Tab = styled.div<{ $active: boolean }>`
  display: flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 4px 4px 0 0;
  background: ${({ $active }) => ($active ? 'var(--color-background)' : 'transparent')};
  color: ${({ $active }) => ($active ? 'var(--color-text)' : 'var(--color-text-3)')};
  cursor: pointer; white-space: nowrap; font-size: 13px;
  &:hover { background: ${({ $active }) => ($active ? 'var(--color-background)' : 'var(--color-background-mute)')}; }
`

const TabLabel = styled.span`
  max-width: 100px; overflow: hidden; text-overflow: ellipsis;
`

const DeadDot = styled.span`
  width: 6px; height: 6px; border-radius: 50%; background: var(--color-error, #f44); flex-shrink: 0;
`

const TabCloseBtn = styled.button`
  display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; border: none;
  border-radius: 3px; background: transparent; color: var(--color-text-3); cursor: pointer;
  &:hover { background: var(--color-background-mute); color: var(--color-text); }
`

const NewTabBtn = styled.button`
  display: flex; align-items: center; justify-content: center; width: 32px; height: 32px; border: none;
  border-radius: 4px; background: transparent; color: var(--color-text-3); cursor: pointer;
  &:hover { background: var(--color-background-mute); color: var(--color-text); }
`

const TabBarRight = styled.div`
  display: flex; align-items: center; gap: 2px; flex-shrink: 0;
`

const TabBarBtn = styled.button`
  display: flex; align-items: center; justify-content: center; width: 32px; height: 32px; border: none;
  border-radius: 4px; background: transparent; color: var(--color-text-3); cursor: pointer;
  &:hover { background: var(--color-background-mute); color: var(--color-text); }
`

const TermArea = styled.div`
  flex: 1; min-height: 0; overflow: hidden; position: relative;
`

export default TerminalPanel
