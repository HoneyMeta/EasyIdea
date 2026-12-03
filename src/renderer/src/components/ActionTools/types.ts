import type { ReactNode } from 'react'

/** Core tools are always on the toolbar; quick tools fold behind a "more" button when there are several. */
export type ToolGroup = 'core' | 'quick'

/** An entry of a tool's menu: a tool without a menu of its own. */
export type ToolEntry = Omit<ActionTool, 'children'>

/** A button of the code-block toolbar. */
export interface ActionTool {
  id: string
  type: ToolGroup
  /** Position: the higher the number, the further left. */
  order: number
  icon: ReactNode
  /** Tooltip and accessible name. */
  tooltip?: string
  /** Hides the tool while it returns false. */
  visible?(): boolean
  onClick?(): void
  /** Turns the button into a menu of these entries. */
  children?: ToolEntry[]
}
