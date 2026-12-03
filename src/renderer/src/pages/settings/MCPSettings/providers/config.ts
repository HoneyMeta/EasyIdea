import { ai302 } from './302ai'
import { bailian } from './bailian'
import type { McpSyncSource } from './common'
import { lanyun } from './lanyun'
import { mcprouter } from './mcprouter'
import { modelscope } from './modelscope'

export type { McpSyncSource as ProviderConfig } from './common'

/** The MCP marketplaces listed under "Providers" in the MCP settings menu, in menu order. */
export const providers: McpSyncSource[] = [bailian, modelscope, lanyun, ai302, mcprouter]

/** `provider.*` labels are translated; brand names are shown as they are. */
export const getProviderDisplayName = (provider: McpSyncSource, t: (key: string) => string): string =>
  provider.label.startsWith('provider.') ? t(provider.label) : provider.label
