import {
  Archive,
  Brain,
  Cloud,
  Code,
  Gear,
  GitBranch,
  Info,
  Package,
  Palette,
  PawPrint,
  Robot,
  Sigma,
  TreeStructure,
  WarningCircle
} from '@phosphor-icons/react'
import { Navbar, NavbarCenter } from '@renderer/components/app/Navbar'
import { McpLogo } from '@renderer/components/Icons'
import Scrollbar from '@renderer/components/Scrollbar'
import { useTour } from '@renderer/hooks/useTour'
import MCPSettings from '@renderer/pages/settings/MCPSettings'
import ModelSettings from '@renderer/pages/settings/ModelSettings/ModelSettings'
import { getSettingsTourSteps } from '@renderer/services/tour'
import type { ElementType, FC } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import styled from 'styled-components'

import AboutSettings from './AboutSettings'
import ArchivedSessionsSettings from './ArchivedSessionsSettings'
import CodeEditorSettings from './CodeEditorSettings'
import DesktopPetSettings from './DesktopPetSettings'
import GeneralSettings from './GeneralSettings'
import GitSettings from './GitSettings'
import InterfaceSettings from './InterfaceSettings'
import OpenCodeMemorySettings from './OpenCodeMemorySettings'
import { ProviderList } from './ProviderSettings'
import ResearchClawSettings from './ResearchClawSettings'
import SubagentSettings from './SubagentSettings'
import TeXSettings from './TeXSettings'
import TroubleshootingSettings from './TroubleshootingSettings'

type NavIcon = ElementType<{ size?: number }>
/** A section: route, icon, then the title and description as [key, fallback] (no fallback: the key only). */
type Section = [path: string, icon: NavIcon, title: [string, string?], description: [string, string]]

const NO_BORDER = { borderRight: 'none' }
const McpIcon: NavIcon = ({ size = 18 }) => <McpLogo width={size} height={size} />

/** The sections by group, as the menu lists them. */
const GROUPS: { key: string; title: [string, string]; sections: Section[] }[] = [
  {
    key: 'ai',
    title: ['settings.nav.groups.ai', 'AI 配置'],
    sections: [
      ['provider', Cloud, ['settings.provider.title'], ['settings.nav.provider.description', '供应商、密钥和连接状态']],
      ['model', Package, ['settings.model'], ['settings.nav.model.description', '默认模型与能力开关']],
      [
        'memory',
        Brain,
        ['opencodeMemory.settings.title', '全局记忆'],
        ['settings.nav.memory.description', '长期偏好、画像和记忆存储']
      ],
      [
        'subagents',
        TreeStructure,
        ['subagents.settings.title', '子 Agent'],
        ['settings.nav.subagents.description', '内置与自定义子 Agent']
      ]
    ]
  },
  {
    key: 'workspace',
    title: ['settings.nav.groups.workspace', '工作台'],
    sections: [
      ['general', Gear, ['settings.general.label'], ['settings.nav.general.description', '语言、代理和启动选项']],
      // the interface title falls back by language (see interfaceTitle below)
      ['interface', Palette, ['settings.interface.title'], ['settings.nav.interface.description', '主题和显示偏好']],
      [
        'code-editor',
        Code,
        ['settings.code_editor.title', '代码编辑器'],
        ['settings.nav.codeEditor.description', '编辑器与编程体验']
      ]
    ]
  },
  {
    key: 'research',
    title: ['settings.nav.groups.research', '科研能力'],
    sections: [
      ['mcp', McpIcon, ['settings.mcp.title', 'MCP 中心'], ['settings.nav.mcp.description', '工具服务器与协议能力']],
      ['git', GitBranch, ['settings.git.title'], ['settings.nav.git.description', '版本控制和仓库设置']],
      ['tex', Sigma, ['settings.tex.title', 'TeX 编译器'], ['settings.nav.tex.description', '论文编译环境']],
      [
        'research-claw',
        Robot,
        ['settings.researchClaw.title'],
        ['settings.nav.researchClaw.description', '研究抓取与自动化']
      ],
      [
        'archived-sessions',
        Archive,
        ['settings.archivedSessions.title', '已归档会话'],
        ['settings.nav.archivedSessions.description', '查看、还原或删除已归档的 AI 会话']
      ],
      [
        'desktop-pet',
        PawPrint,
        ['settings.desktopPet.title', '桌面宠物'],
        ['settings.nav.desktopPet.description', '桌宠开关、皮肤与大小']
      ]
    ]
  },
  {
    key: 'support',
    title: ['settings.nav.groups.support', '支持'],
    sections: [
      [
        'troubleshooting',
        WarningCircle,
        ['settings.troubleshooting.title'],
        ['settings.nav.troubleshooting.description', '诊断、修复和日志']
      ],
      ['about', Info, ['settings.about.title', '关于'], ['settings.nav.about.description', '版本与产品信息']]
    ]
  }
]

/** The pages under /settings/<path>. */
const PAGES: [path: string, Page: FC][] = [
  ['provider', ProviderList],
  ['model', ModelSettings],
  ['memory', OpenCodeMemorySettings],
  ['subagents', SubagentSettings],
  ['general/*', GeneralSettings],
  ['interface', InterfaceSettings],
  ['code-editor', CodeEditorSettings],
  ['mcp/*', MCPSettings],
  ['git', GitSettings],
  ['tex', TeXSettings],
  ['research-claw', ResearchClawSettings],
  ['archived-sessions', ArchivedSessionsSettings],
  ['desktop-pet', DesktopPetSettings],
  ['troubleshooting', TroubleshootingSettings],
  ['about', AboutSettings]
]

/** The settings window: the grouped menu on the left, the open section on the right. */
const Settings: FC = () => {
  const pathname = useLocation().pathname
  const { t, i18n } = useTranslation()
  const [ready, setReady] = useState(false)
  const interfaceTitle = i18n.resolvedLanguage === 'zh-CN' ? '界面' : 'Interface'
  const say = ([key, fallback]: [string, string?]) =>
    key === 'settings.interface.title' ? t(key, interfaceTitle) : fallback === undefined ? t(key) : t(key, fallback)

  useTour({ tourId: 'settings', steps: getSettingsTourSteps(t), autoStart: true, delay: 800 })

  // The menu paints one frame before the section: rendering a large section (the provider list
  // with its models) in the same frame could stall Electron's compositor until the window moved.
  useEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true))
    return () => cancelAnimationFrame(frame)
  }, [])

  return (
    <Shell>
      <Navbar>
        <NavbarCenter style={NO_BORDER}>{t('settings.title')}</NavbarCenter>
      </Navbar>
      <div
        id="content-container"
        className="flex h-[calc(100vh_-_var(--navbar-height))] flex-1 flex-row bg-[var(--settings-shell-background)] py-px">
        <Menu>
          <div className="flex flex-col gap-[4px] px-[10px] pt-[8px] pb-[2px]">
            <div className="font-bold text-[10px] text-[var(--settings-menu-muted)] uppercase tracking-[0.08em]">
              {t('settings.nav.kicker', 'Research Workbench')}
            </div>
            <div className="font-extrabold text-[18px] text-[var(--color-text)] leading-[1.35]">
              {t('settings.title')}
            </div>
          </div>
          {GROUPS.map((group) => (
            <div key={group.key} className="flex flex-col gap-[6px]">
              <div className="px-[10px] font-bold text-[11px] text-[var(--settings-menu-muted)] leading-[1.5]">
                {say(group.title)}
              </div>
              {group.sections.map(([path, Icon, title, description]) => {
                const to = `/settings/${path}`
                return (
                  <MenuLink key={path} to={to}>
                    <Entry className={pathname.startsWith(to) ? 'active' : ''}>
                      <span className="entry-icon">
                        <Icon size={18} />
                      </span>
                      <span className="flex min-w-0 flex-col gap-[3px]">
                        <span className="entry-title">{say(title)}</span>
                        <span className="entry-description">{say(description)}</span>
                      </span>
                    </Entry>
                  </MenuLink>
                )
              })}
            </div>
          ))}
        </Menu>
        <div className="flex h-full min-w-0 flex-1 bg-[var(--settings-content-background)] p-[14px]">
          <Frame>
            {ready ? (
              <Routes>
                {/* /settings alone opened an empty pane before; it goes to the first section now */}
                <Route index element={<Navigate to="provider" replace />} />
                {PAGES.map(([path, Page]) => (
                  <Route key={path} path={path} element={<Page />} />
                ))}
              </Routes>
            ) : (
              <Placeholder />
            )}
          </Frame>
        </div>
      </div>
    </Shell>
  )
}

/** What shows for the one frame before the section renders. */
const Placeholder: FC = () => (
  <div className="flex flex-1 flex-col gap-[18px] p-[22px]">
    <div className="flex items-center gap-[12px]">
      <div className="h-[44px] w-[44px] rounded-[14px] bg-[color-mix(in_srgb,var(--color-primary)_14%,var(--color-background-mute)_86%)]" />
      <div>
        <Bone $width="180px" />
        <Bone $width="112px" $muted />
      </div>
    </div>
    <div className="flex max-w-[780px] flex-col gap-[12px] rounded-[16px] border border-[var(--color-border-soft)] bg-[color-mix(in_srgb,var(--color-background)_72%,var(--color-background-soft)_28%)] p-[18px]">
      <Bone $width="42%" />
      <Slab />
      <Slab />
      <Slab $short />
    </div>
  </div>
)

const Shell = styled.div`
  --settings-shell-background: #0d1217;
  --settings-menu-background: linear-gradient(180deg, #111820 0%, #0d1319 100%);
  --settings-content-background: #151b22;
  --settings-menu-hover-background: rgba(255, 255, 255, 0.05);
  --settings-menu-active-background: color-mix(in srgb, var(--color-primary) 16%, rgba(255, 255, 255, 0.07) 84%);
  --settings-menu-border: rgba(255, 255, 255, 0.09);
  --settings-menu-muted: rgba(203, 213, 225, 0.58);
  display: flex; flex-direction: column; flex: 1; background: var(--settings-shell-background);
  [theme-mode='light'] & {
    --settings-shell-background: #eef3f1;
    --settings-menu-background: linear-gradient(180deg, #f8faf8 0%, #eef3f1 100%);
    --settings-content-background: #f7faf8;
    --settings-menu-hover-background: rgba(255, 255, 255, 0.72);
    --settings-menu-active-background: color-mix(in srgb, var(--color-primary) 11%, #ffffff 89%);
    --settings-menu-border: rgba(15, 23, 42, 0.08);
    --settings-menu-muted: rgba(71, 85, 105, 0.68);
  }
`

const Menu = styled(Scrollbar)`
  display: flex; flex-direction: column; gap: 14px; padding: 14px 10px; user-select: none;
  width: calc(var(--settings-width) + 28px); min-width: calc(var(--settings-width) + 28px);
  border-right: 1px solid var(--settings-menu-border); background: var(--settings-menu-background);
`

const MenuLink = styled(Link)`
  color: var(--color-text-1); text-decoration: none;
`

/** A menu entry; the open one is raised, with a bar on its left. */
const Entry = styled.div`
  position: relative; display: flex; flex-direction: row; align-items: flex-start; gap: 11px; width: 100%;
  padding: 9px 10px; overflow: hidden; cursor: pointer; border: 1px solid transparent; border-radius: 12px;
  font-size: 13px; font-weight: 500;
  transition: background 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease, transform 0.18s ease;
  &:hover { background: var(--settings-menu-hover-background); transform: translateX(1px); }
  &.active {
    background: var(--settings-menu-active-background); border: 1px solid var(--settings-menu-border);
    box-shadow: 0 10px 22px rgba(0, 0, 0, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  }
  &.active::before {
    content: ''; position: absolute; top: 12px; bottom: 12px; left: 0; width: 3px; border-radius: 999px;
    background: var(--color-primary);
  }
  .entry-icon {
    display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; width: 30px; height: 30px;
    border-radius: 10px; color: var(--color-text-2);
    background: color-mix(in srgb, var(--color-background) 74%, transparent);
    border: 1px solid color-mix(in srgb, var(--settings-menu-border) 82%, transparent);
  }
  &.active .entry-icon {
    color: var(--color-primary); background: color-mix(in srgb, var(--color-primary) 14%, var(--color-background) 86%);
    border-color: color-mix(in srgb, var(--color-primary) 24%, var(--settings-menu-border) 76%);
  }
  .entry-title {
    overflow: hidden; color: var(--color-text); font-size: 13px; font-weight: 700; line-height: 1.35;
    text-overflow: ellipsis; white-space: nowrap;
  }
  .entry-description {
    display: -webkit-box; overflow: hidden; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
    color: var(--settings-menu-muted); font-size: 11px; line-height: 1.35;
  }
`

/** The rounded pane the open section fills. */
const Frame = styled.div`
  display: flex; flex: 1; min-width: 0; min-height: 0; overflow: hidden; border-radius: 18px;
  border: 1px solid var(--settings-menu-border);
  background: linear-gradient(180deg, var(--color-background) 0%, var(--color-background-soft) 100%);
  box-shadow: 0 16px 34px rgba(0, 0, 0, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.05);
  > * { flex: 1; min-width: 0; min-height: 0; }
  [theme-mode='light'] & { box-shadow: 0 18px 34px rgba(15, 23, 42, 0.07), inset 0 1px 0 rgba(255, 255, 255, 0.72); }
`

const Bone = styled.div<{ $muted?: boolean; $width: string }>`
  width: ${({ $width }) => $width}; max-width: 100%; border-radius: 999px;
  height: ${({ $muted }) => ($muted ? '10px' : '14px')}; margin-top: ${({ $muted }) => ($muted ? '8px' : '0')};
  background: color-mix(in srgb, ${({ $muted }) => ($muted ? 'var(--color-text-3) 12%' : 'var(--color-text-2) 16%')}, transparent);
`

const Slab = styled.div<{ $short?: boolean }>`
  width: ${({ $short }) => ($short ? '66%' : '100%')}; height: 46px; border-radius: 12px;
  background: color-mix(in srgb, var(--color-text-3) 8%, transparent);
`

export default Settings
