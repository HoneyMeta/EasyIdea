const MAP_SCOPED_EASYIDEA_DOMAIN_TOOLS = new Set([
  'idea_get_main_branch',
  'idea_get_all_nodes',
  'idea_get_node_detail',
  'idea_get_block_detail',
  'idea_add_node',
  'idea_edit_node',
  'idea_split_block',
  'idea_delete_node',
  'idea_set_main_branch',
  'idea_delete_map'
])

export const PROJECT_AGNOSTIC_EASYIDEA_DOMAIN_TOOLS = new Set(['search_papers'])

function hasNonEmptyStringArg(toolArgs: Record<string, unknown> | undefined, key: string): boolean {
  const value = toolArgs?.[key]
  return typeof value === 'string' && value.trim().length > 0
}

export function canExecuteEasyIdeaDomainToolWithoutProject(
  toolName?: string,
  toolArgs?: Record<string, unknown>
): boolean {
  const normalizedToolName = String(toolName || '').trim()
  if (normalizedToolName.startsWith('office_')) {
    return true
  }

  if (PROJECT_AGNOSTIC_EASYIDEA_DOMAIN_TOOLS.has(normalizedToolName)) {
    return true
  }

  if (MAP_SCOPED_EASYIDEA_DOMAIN_TOOLS.has(normalizedToolName) && hasNonEmptyStringArg(toolArgs, 'mapId')) {
    return true
  }

  return false
}
