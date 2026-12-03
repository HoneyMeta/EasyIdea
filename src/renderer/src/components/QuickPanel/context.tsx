import type { PropsWithChildren } from 'react'
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { QuickPanelContextType, QuickPanelOpenOptions } from './types'

/** A closed panel keeps its rows this long, so they stay visible while it slides away. */
const FORGET_AFTER_MS = 200
const DEFAULT_PAGE_SIZE = 7

type Shown = Required<Pick<QuickPanelOpenOptions, 'list' | 'symbol'>> &
  Omit<QuickPanelOpenOptions, 'list' | 'symbol'> & { visible: boolean; opened: number }

const NOTHING: Shown = { list: [], symbol: '', visible: false, opened: 0 }

export const QuickPanelContext = createContext<(QuickPanelContextType & { readonly opened: number }) | null>(null)

/** Holds the one quick panel of a composer: whoever opens it, the view shows it. */
export function QuickPanelProvider({ children }: PropsWithChildren) {
  const [shown, setShown] = useState<Shown>(NOTHING)
  const forgetTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const stopForgetting = () => {
    if (forgetTimer.current) clearTimeout(forgetTimer.current)
    forgetTimer.current = null
  }

  const open = useCallback((options: QuickPanelOpenOptions) => {
    stopForgetting()
    setShown((before) => ({ ...options, visible: true, opened: before.opened + 1 }))
  }, [])

  const close = useCallback(() => {
    setShown((before) => ({ ...before, visible: false, manageListExternally: false }))
    stopForgetting()
    forgetTimer.current = setTimeout(() => {
      forgetTimer.current = null
      setShown((before) => ({ ...NOTHING, opened: before.opened }))
    }, FORGET_AFTER_MS)
  }, [])

  useEffect(() => stopForgetting, [])

  const value = useMemo(
    () => ({
      open,
      close,
      opened: shown.opened,
      isVisible: shown.visible,
      symbol: shown.symbol,
      list: shown.list,
      title: shown.title,
      defaultIndex: typeof shown.defaultIndex === 'number' ? Math.max(-1, shown.defaultIndex) : -1,
      pageSize: shown.pageSize ?? DEFAULT_PAGE_SIZE,
      triggerInfo: shown.triggerInfo,
      manageListExternally: shown.manageListExternally ?? false
    }),
    [open, close, shown]
  )

  return <QuickPanelContext value={value}>{children}</QuickPanelContext>
}

/** The quick panel of the surrounding provider. */
export function useQuickPanel() {
  const panel = use(QuickPanelContext)
  if (!panel) throw new Error('useQuickPanel must be used within a QuickPanelProvider')
  return panel
}
