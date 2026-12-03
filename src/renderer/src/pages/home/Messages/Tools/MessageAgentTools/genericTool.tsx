/**
 * The card of any tool without a card of its own (EasyIdea's domain tools, MCP tools reached through
 * OpenCode, ApplyPatch, List, …): a readable name and description in the header, the input and the
 * output as key/value tables inside.
 */
import { Wrench } from '@phosphor-icons/react'
import type { TFunction } from 'i18next'

import { ToolArgsTable } from '../shared/ArgsTable'
import ToolHeader from '../ToolHeader'
import type { ToolView } from './types'

/** Tools with a label and a description under researchClawTools.<id> in the locales. */
const DESCRIBED_TOOLS = new Set([
  ...['researchclaw_list_projects', 'researchclaw_check_latex', 'researchclaw_configure_tex_compiler'],
  ...['researchclaw_install_latex', 'researchclaw_create_project', 'researchclaw_build_idea_map'],
  ...['researchclaw_open_project', 'researchclaw_explore_academic_literature', 'researchclaw_update_writing_draft'],
  ...['researchclaw_update_report_slides', 'researchclaw_open_project_module', 'researchclaw_open_browser_research'],
  ...['coding_generate_and_verify', 'writing_generate_and_compile', 'writing_update_content'],
  ...['report_get_styles', 'report_get_slides', 'report_get_slide_details', 'report_save_html_slide'],
  ...['report_save_html_deck', 'report_validate_html_deck', 'report_export_deck', 'report_patch_html_slide'],
  ...['report_get_template', 'report_save_ai_slides', 'report_insert_slide', 'report_bind_slide_asset'],
  ...['report_replace_slide', 'report_update_slide_elements', 'idea_add_node', 'idea_edit_node', 'idea_delete_node'],
  ...['writing_scan_templates', 'writing_set_template', 'writing_compile_latex'],
  ...['terminal_exec', 'terminal_exec_background', 'terminal_read', 'terminal_kill']
])

const MCP_PREFIX = 'mcp__'

/** `mcp__server__tool__name` reads as `server:tool:name`. */
function mcpDisplayName(name: string): string | undefined {
  if (!name.startsWith(MCP_PREFIX)) return undefined
  const segments = name.slice(MCP_PREFIX.length).split('__')
  return segments.length > 1 ? segments.join(':') : undefined
}

/** A table-friendly value: objects and arrays as they are, anything else as `{ value }`. */
function asFields(value: unknown): Record<string, unknown> | unknown[] | null {
  if (value === undefined || value === null) return null
  return typeof value === 'object' ? (value as Record<string, unknown>) : { value }
}

function nameAndDescription(toolName: string, t: TFunction): [string, string] {
  if (DESCRIBED_TOOLS.has(toolName)) {
    return [t(`researchClawTools.${toolName}.label`), t(`researchClawTools.${toolName}.description`)]
  }
  const kind = toolName.startsWith(MCP_PREFIX) ? 'mcpServerTool' : 'tool'
  return [mcpDisplayName(toolName) ?? toolName, t(`message.tools.labels.${kind}`)]
}

export function genericView(toolName: string, input: unknown, output: unknown, t: TFunction): ToolView {
  const [name, description] = nameAndDescription(toolName, t)
  const inputFields = asFields(input)
  const outputFields = asFields(output)
  return {
    key: 'unknown-tool',
    label: <ToolHeader toolName={name} icon={<Wrench className="h-4 w-4" />} params={description} />,
    children: (
      <div className="space-y-1">
        {inputFields && <ToolArgsTable args={inputFields} title={t('message.tools.sections.input')} />}
        {outputFields && <ToolArgsTable args={outputFields} title={t('message.tools.sections.output')} />}
        {!inputFields && !outputFields && (
          <div className="p-3 text-foreground-500 text-xs">{t('message.tools.noData')}</div>
        )}
      </div>
    )
  }
}
