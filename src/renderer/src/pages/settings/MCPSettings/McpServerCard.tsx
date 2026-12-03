import { ArrowSquareUpRight, Gear, XCircle } from '@phosphor-icons/react'
import { ErrorBoundary } from '@renderer/components/ErrorBoundary'
import { DeleteIcon } from '@renderer/components/Icons'
import GeneralPopup from '@renderer/components/Popups/GeneralPopup'
import Scrollbar from '@renderer/components/Scrollbar'
import { getMcpTypeLabel } from '@renderer/i18n/label'
import type { MCPServer } from '@renderer/types'
import { formatErrorMessage } from '@renderer/utils/error'
import { Alert, Button, Space, Switch, Tag, Tooltip, Typography } from 'antd'
import type { FC, MouseEvent, ReactNode } from 'react'
import { useCallback } from 'react'
import type { FallbackProps } from 'react-error-boundary'
import { useTranslation } from 'react-i18next'

type Version = string | null

export interface CardActions {
  setRunning: (on: boolean) => void
  remove: () => void
  open: () => void
  visit: (url: string) => void
}

interface Props {
  server: MCPServer
  /** Shown while the server runs and answered. */
  version?: Version
  busy: boolean
  actions: CardActions
  /** Built-in servers cannot be deleted; workspace servers cannot be changed at all. */
  builtin: boolean
  fromWorkspace: boolean
}

const pill = { borderRadius: 20, margin: 0 } as const
const SWITCH_GAP = { marginRight: 4 }
const ERROR_TEXT = { color: 'var(--color-status-error)' }
const { Paragraph } = Typography
const quiet = (event: MouseEvent) => event.stopPropagation()

const badge = (key: string, color: string, text: ReactNode) => (
  <Tag key={key} color={color} style={pill}>
    {text}
  </Tag>
)

/** A server in the MCP list: switch, delete and settings buttons, description and badges. */
const McpServerCard: FC<Props> = ({ server, version, busy, actions, builtin, fromWorkspace }) => {
  const { t } = useTranslation()
  const cannotDelete = builtin || fromWorkspace

  let whyLocked = t('common.delete')
  if (builtin) whyLocked = t('settings.mcp.builtinDeleteDisabled', '内置 MCP 不可卸载')
  else if (fromWorkspace) whyLocked = t('settings.mcp.workspaceReadonly', '工作区导入 MCP 为只读')

  // drawn instead of the card when it fails to render (a stored server with broken fields)
  const BrokenCard = useCallback(
    ({ error }: FallbackProps) => {
      const details = formatErrorMessage(error)
      const showDetails = (event: MouseEvent) => {
        quiet(event)
        GeneralPopup.show({
          content: (
            <div
              className="text-[var(--color-status-error)]"
              style={{ padding: 8, marginRight: 20, textWrap: 'pretty', fontFamily: 'monospace', userSelect: 'text' }}>
              {details}
            </div>
          )
        })
      }
      const removeBroken = (event: MouseEvent) => {
        quiet(event)
        if (!cannotDelete) actions.remove()
      }
      const iconButton = (hint: string, icon: ReactNode, onClick: (event: MouseEvent) => void, disabled = false) => (
        <Button
          danger
          size="small"
          type="text"
          disabled={disabled}
          onClick={onClick}
          icon={<Tooltip title={hint}>{icon}</Tooltip>}
        />
      )
      return (
        <Alert
          showIcon
          type="error"
          onClick={showDetails}
          message={invalidTitle}
          style={{ alignItems: 'flex-start', height: 125, padding: 12 }}
          description={
            <Paragraph ellipsis={{ rows: 3 }} style={ERROR_TEXT}>
              {details}
            </Paragraph>
          }
          action={
            <Space.Compact>
              {iconButton(t('error.boundary.details'), <XCircle size={16} />, showDetails)}
              {iconButton(whyLocked, <DeleteIcon size={16} />, removeBroken, cannotDelete)}
            </Space.Compact>
          }
        />
      )
    },
    [actions, cannotDelete, whyLocked, t]
  )

  const badges = [badge('type', 'processing', getMcpTypeLabel(server.type ?? 'stdio'))]
  if (server.installSource === 'builtin')
    badges.push(badge('builtin', 'gold', t('settings.mcp.badges.builtin', '内置')))
  if (server.installSource === 'registry')
    badges.push(badge('registry', 'geekblue', t('settings.mcp.badges.registry', 'Registry')))
  if (fromWorkspace) {
    badges.push(badge('workspace', 'purple', t('settings.mcp.badges.workspace', '工作区导入')))
    badges.push(badge('readonly', 'default', t('common.readonly', '只读')))
  }
  if (server.provider) badges.push(badge('provider', 'success', server.provider))
  for (const tag of server.tags ?? []) if (typeof tag === 'string') badges.push(badge(`tag:${tag}`, 'default', tag))

  const site = server.providerUrl
  const about = server.description
  const invalidTitle = t('error.boundary.mcp.invalid')
  const shade = server.isActive ? 'opacity-100' : 'opacity-60'

  return (
    <ErrorBoundary fallbackComponent={BrokenCard}>
      <div
        onClick={actions.open}
        className={`mb-[5px] flex h-[125px] w-full flex-col rounded-[var(--list-item-border-radius)] border-[0.5px] border-[var(--color-border)] bg-[var(--color-background)] py-2.5 pr-2.5 pl-4 transition-all duration-200 hover:border-[var(--color-primary)] hover:opacity-100 hover:shadow-[0_2px_8px_rgba(0,0,0,0.1)] ${shade}`}>
        <div className="mb-[5px] flex items-center">
          <div className="flex flex-1 items-center gap-1 overflow-hidden whitespace-nowrap">
            {server.logoUrl ? (
              <img className="mr-2 h-6 w-6 rounded object-cover" src={server.logoUrl} alt={`${server.name} logo`} />
            ) : null}
            <Typography.Text ellipsis={{ tooltip: true }} style={{ fontSize: 15, fontWeight: 500 }}>
              {server.name}
            </Typography.Text>
            {site ? (
              <Button
                data-no-dnd
                size="small"
                type="text"
                shape="circle"
                icon={<ArrowSquareUpRight size={14} />}
                onClick={(event) => {
                  quiet(event)
                  actions.visit(site)
                }}
              />
            ) : null}
          </div>
          <div className="ml-2 flex items-center" onClick={quiet}>
            <Tooltip title={fromWorkspace ? whyLocked : undefined}>
              <Switch
                data-no-dnd
                key={server.id}
                size="small"
                checked={server.isActive}
                loading={busy}
                disabled={fromWorkspace}
                onChange={actions.setRunning}
                style={SWITCH_GAP}
              />
            </Tooltip>
            <Tooltip title={whyLocked}>
              <Button
                danger
                data-no-dnd
                type="text"
                shape="circle"
                disabled={cannotDelete}
                onClick={cannotDelete ? undefined : actions.remove}
                icon={<DeleteIcon className="lucide-custom" size={14} />}
              />
            </Tooltip>
            <Button data-no-dnd type="text" shape="circle" icon={<Gear size={14} />} onClick={actions.open} />
          </div>
        </div>
        <div className="line-clamp-3 h-[50px] w-full overflow-hidden break-words text-[var(--color-text-2)] text-xs">
          {about}
        </div>
        <Scrollbar className="mt-2.5 flex min-h-[22px] flex-row items-center justify-start gap-1 overflow-x-auto [&::-webkit-scrollbar]:hidden">
          {version ? (
            <Tag color="#108ee9" style={{ ...pill, fontWeight: 500, maxWidth: '6rem' }}>
              <Typography.Text ellipsis={{ tooltip: true }} style={{ color: 'white', fontSize: 'inherit' }}>
                {version}
              </Typography.Text>
            </Tag>
          ) : null}
          {badges}
        </Scrollbar>
      </div>
    </ErrorBoundary>
  )
}

export default McpServerCard
