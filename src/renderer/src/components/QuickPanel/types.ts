import type { ReactNode } from 'react'

/** The symbols panels are opened with: '/' from the composer, 'file' from the attachment menu. */
export enum QuickPanelReservedSymbol {
  Root = '/',
  File = 'file'
}

/** Why a panel closed: a key, a click, the trigger symbol being deleted, ... */
export type QuickPanelCloseAction = string | undefined

/** How a panel was opened: by typing its symbol at `position` of `originalText`, or by a button. */
export interface QuickPanelTriggerInfo {
  type: 'button' | 'input'
  position?: number
  originalText?: string
}

/** What a row's action is told when it runs. */
export interface QuickPanelCallBackOptions {
  context: QuickPanelContextType
  action: QuickPanelCloseAction
  item: QuickPanelListItem
  /** The typed search, with its symbol. */
  searchText?: string
}

/**
 * One row. `isSelected` shows a check mark, `isMenu` marks a row that opens another panel (the current
 * one is kept for going back), `disabled` rows cannot be run.
 */
export type QuickPanelListItem = Partial<Record<'isSelected' | 'isMenu' | 'disabled', boolean>> & {
  label: ReactNode
  description?: ReactNode
  /** Plain text to search by, for rows whose label or description is not a string. */
  filterText?: string
  icon: ReactNode
  /** Shown at the right end instead of the check mark or the submenu arrow. */
  suffix?: ReactNode
  action?(options: QuickPanelCallBackOptions): void
}

export interface QuickPanelOpenOptions {
  /** Which panel this is ('/', 'file', ...); it does not open anything by itself. */
  symbol: string
  list: QuickPanelListItem[]
  /** Shown at the left of the footer. */
  title?: string
  /** Row highlighted when the panel opens; none by default. */
  defaultIndex?: number
  /** Rows shown at once, and the step of the paging keys (7 by default). */
  pageSize?: number
  triggerInfo?: QuickPanelTriggerInfo
  /** The opener filters the rows itself: typing does not narrow them. */
  manageListExternally?: boolean
}

/** The open panel as its provider shares it, with the functions to open and close panels. */
export type QuickPanelContextType = Readonly<
  Required<Pick<QuickPanelOpenOptions, 'symbol' | 'list' | 'defaultIndex' | 'pageSize' | 'manageListExternally'>> &
    Pick<QuickPanelOpenOptions, 'title' | 'triggerInfo'> & {
      open(options: QuickPanelOpenOptions): void
      close(action?: QuickPanelCloseAction): void
      isVisible: boolean
    }
>
