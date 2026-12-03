import { Info, Lightning } from '@phosphor-icons/react'
import { McpLogo } from '@renderer/components/Icons'
import type { MCPServer, MCPTool } from '@renderer/types'
import { isToolAutoApproved } from '@renderer/utils/mcp-tools'
import { Badge, Descriptions, Empty, Switch, Table, Tag, Tooltip, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { note, ParameterName, strong } from './sectionParts'

type ToolFlag = (tool: MCPTool, on: boolean) => void

interface Props {
  tools: MCPTool[]
  server: MCPServer
  /** Turns a tool on or off for this server. */
  onUse: ToolFlag
  /** Lets a tool run without asking, or not. */
  onAutoApprove: ToolFlag
  readOnly?: boolean
}

/** Badge colour per JSON-schema type of a tool parameter. */
const TYPE_COLOR: Record<string, string> = {
  string: 'blue',
  number: 'green',
  boolean: 'purple',
  object: 'orange',
  array: 'cyan'
}

type SchemaProperty = { type?: string; description?: string; enum?: string[] }

const css = {
  stack: 'flex flex-col gap-1',
  typeRow: 'flex items-center gap-2',
  head: 'flex items-center justify-center gap-1',
  name: 'flex flex-col items-start gap-1',
  nameRow: 'flex items-center gap-1'
}

const columnHead = (icon: ReactNode, label: string) => (
  <div className={css.head}>
    {icon}
    {strong(label)}
  </div>
)

function Parameter({ property }: { property: SchemaProperty }) {
  const { t } = useTranslation()
  const typeLabel = <Typography.Text type="secondary">{property.type}</Typography.Text>
  const color = TYPE_COLOR[property.type ?? ''] ?? 'default'
  return (
    <div className={css.stack}>
      <div className={css.typeRow}>{property.type ? <Badge color={color} text={typeLabel} /> : null}</div>
      {property.description ? note(property.description) : null}
      {property.enum ? (
        <div className="mt-1">
          <Typography.Text type="secondary">{t('settings.mcp.tools.inputSchema.enum.allowedValues')}</Typography.Text>
          <div className="mt-1 flex flex-wrap gap-1">
            {property.enum.map((value, at) => (
              <Tag key={at}>{value}</Tag>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}

/** The tools tab: one row per tool with its on/off and auto-approve switches; rows expand to the input schema. */
const MCPToolsSection = ({ tools, server, onUse, onAutoApprove, readOnly = false }: Props) => {
  const { t } = useTranslation()
  const inUse = (tool: MCPTool) => !server.disabledTools?.includes(tool.name)
  const approved = (tool: MCPTool) => isToolAutoApproved(tool, server)

  const approvalHint = (tool: MCPTool) => {
    if (readOnly) return t('settings.mcp.workspaceReadonly', '工作区导入 MCP 为只读')
    if (!inUse(tool)) return t('settings.mcp.tools.autoApprove.tooltip.howToEnable')
    if (approved(tool)) return t('settings.mcp.tools.autoApprove.tooltip.enabled')
    return t('settings.mcp.tools.autoApprove.tooltip.disabled')
  }

  const inputSchema = (tool: MCPTool) => {
    const properties = tool.inputSchema?.properties as Record<string, SchemaProperty> | undefined
    if (!properties) return null
    const required = tool.inputSchema.required ?? []
    const items = Object.entries(properties).map(([name, property]) => ({
      key: name,
      label: <ParameterName name={name} required={required.includes(name)} />,
      children: <Parameter property={property} />
    }))
    return <Descriptions bordered column={1} size="small" items={items} style={{ userSelect: 'text' }} />
  }

  const nameCell = (tool: MCPTool) => {
    const { name, description, id } = tool
    return (
      <div className={css.name}>
        <div className={css.nameRow}>
          <Typography.Text strong ellipsis={{ tooltip: name }}>
            {name}
          </Typography.Text>
          <Tooltip mouseEnterDelay={0} title={`ID: ${id}`}>
            <Info size={14} />
          </Tooltip>
        </div>
        {description ? (
          <Typography.Paragraph ellipsis={{ rows: 1, expandable: true }} type="secondary" style={{ fontSize: '13px' }}>
            {description}
          </Typography.Paragraph>
        ) : null}
      </div>
    )
  }

  const columns: ColumnsType<MCPTool> = [
    {
      key: 'name',
      dataIndex: 'name',
      title: strong(t('settings.mcp.tools.availableTools')),
      filterSearch: true,
      filters: tools.map(({ name }) => ({ text: name, value: name })),
      onFilter: (value, tool) => tool.name === value,
      render: (_value, tool) => nameCell(tool)
    },
    {
      key: 'enable',
      align: 'center',
      width: 150,
      title: columnHead(<McpLogo width={14} height={14} style={{ opacity: 0.8 }} />, t('settings.mcp.tools.enable')),
      render: (_value, tool) => (
        <Switch size="small" disabled={readOnly} checked={inUse(tool)} onChange={(on) => onUse(tool, on)} />
      )
    },
    {
      key: 'autoApprove',
      align: 'center',
      width: 150,
      title: columnHead(<Lightning size={14} color="red" />, t('settings.mcp.tools.autoApprove.label')),
      render: (_value, tool) => (
        <Tooltip placement="top" title={approvalHint(tool)}>
          <Switch
            size="small"
            disabled={readOnly || !inUse(tool)}
            checked={approved(tool)}
            onChange={(on) => onAutoApprove(tool, on)}
          />
        </Tooltip>
      )
    }
  ]

  return tools.length === 0 ? (
    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('settings.mcp.tools.noToolsAvailable')} />
  ) : (
    <Table
      rowKey="id"
      pagination={false}
      columns={columns}
      dataSource={tools}
      expandable={{ expandedRowRender: inputSchema }}
    />
  )
}

export default MCPToolsSection
