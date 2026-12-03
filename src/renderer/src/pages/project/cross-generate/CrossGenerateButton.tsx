/**
 * CrossGenerateButton - 一秒生成按钮 + 来源模块/子项选择弹窗
 */
import { Lightning, Star, Warning } from '@phosphor-icons/react'
import { CrossModuleService, type ModuleSubItem, type ModuleType } from '@renderer/services/CrossModuleService'
import { Alert, Checkbox, Modal, Spin, Tooltip } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { buildCrossGeneratePromptRequest, type CrossGeneratePromptRequest } from './crossGeneratePrompts'

const MODULE_NAME_KEYS: Record<ModuleType, string> = {
  idea: 'crossGenerate.moduleIdea',
  coding: 'crossGenerate.moduleCoding',
  writing: 'crossGenerate.moduleWriting',
  report: 'crossGenerate.moduleReport',
  datahub: 'crossGenerate.moduleDatahub',
  references: 'crossGenerate.moduleReferences',
  journals: 'crossGenerate.moduleJournals',
  git: 'crossGenerate.moduleGit'
}

const ALL_MODULES: ModuleType[] = ['idea', 'coding', 'writing', 'report', 'datahub', 'references']

interface Props {
  /** 当前模块类型（目标模块） */
  targetModule: ModuleType
  /** 项目ID */
  projectId: string
  /** 触发生成：可见短文案显示在聊天中，完整任务说明作为内部上下文传给 OpenCode */
  onGenerate: (request: CrossGeneratePromptRequest) => void
  /** 是否正在生成中 */
  disabled?: boolean
  /** 用于步骤引导的唯一选择器 */
  tourId?: string
  /** 自定义按钮文案 */
  buttonLabel?: string
}

interface ModuleSelection {
  moduleType: ModuleType
  items: ModuleSubItem[]
  selectedIds: Set<string>
  loading: boolean
  expanded: boolean
}

// 记录哪些 idea map 没有设置主支路
interface IdeaMainBranchStatus {
  mapId: string
  mapName: string
  hasMainBranch: boolean
}

export const CrossGenerateButton: FC<Props> = ({
  targetModule,
  projectId,
  onGenerate,
  disabled,
  tourId,
  buttonLabel
}) => {
  const { t } = useTranslation()
  const moduleLabel = buttonLabel ?? t('crossGenerate.buttonLabel')
  const [open, setOpen] = useState(false)

  // 窄空间自适应：按钮被 flex 挤压导致文字放不下时收成仅图标，空间够了再展开。
  // 文字带 overflow:hidden，被挤压时会先出现裁剪而不是换行，据此判定收起；
  // 收起后记录"再展开所需的容器宽度"，容器变宽越过该阈值时尝试展开（仍放不下会立刻再收起）。
  const buttonRef = useRef<HTMLButtonElement>(null)
  const labelRef = useRef<HTMLSpanElement>(null)
  const reExpandParentWidthRef = useRef(0)
  const [labelCollapsed, setLabelCollapsed] = useState(false)

  useEffect(() => {
    const button = buttonRef.current
    const parent = button?.parentElement
    if (!button || !parent) return

    const evaluate = () => {
      const label = labelRef.current
      if (label) {
        const clippedBy = label.scrollWidth - label.clientWidth
        if (clippedBy > 1) {
          reExpandParentWidthRef.current = parent.clientWidth + clippedBy + 12
          setLabelCollapsed(true)
        }
      } else if (parent.clientWidth >= reExpandParentWidthRef.current) {
        setLabelCollapsed(false)
      }
    }

    const observer = new ResizeObserver(evaluate)
    observer.observe(parent)
    if (labelRef.current) observer.observe(labelRef.current)
    evaluate()
    return () => observer.disconnect()
  }, [labelCollapsed, moduleLabel])
  const [modules, setModules] = useState<ModuleSelection[]>([])
  const [ideaMainBranchStatus, setIdeaMainBranchStatus] = useState<IdeaMainBranchStatus[]>([])

  // 可选的来源模块（排除自身）
  const sourceModules = ALL_MODULES.filter((m) => m !== targetModule)

  // 打开弹窗时加载各模块子项
  useEffect(() => {
    if (!open) return
    const init = sourceModules.map((m) => ({
      moduleType: m,
      items: [] as ModuleSubItem[],
      selectedIds: new Set<string>(),
      loading: true,
      expanded: false
    }))
    setModules(init)
    setIdeaMainBranchStatus([])

    // 并行加载所有模块子项
    sourceModules.forEach((m, idx) => {
      CrossModuleService.getModuleItems(m, projectId).then(async (items) => {
        setModules((prev) => prev.map((mod, i) => (i === idx ? { ...mod, items, loading: false } : mod)))
        // 如果是 idea 模块，检查每个 map 的主支路状态
        if (m === 'idea') {
          const statusList: IdeaMainBranchStatus[] = []
          for (const item of items) {
            const hasMainBranch = await CrossModuleService.ideaHasMainBranch(item.id)
            statusList.push({ mapId: item.id, mapName: item.name, hasMainBranch })
          }
          setIdeaMainBranchStatus(statusList)
        }
      })
    })
  }, [open, projectId]) // eslint-disable-line

  const toggleModule = useCallback((idx: number, checked: boolean) => {
    setModules((prev) =>
      prev.map((mod, i) => {
        if (i !== idx) return mod
        const selectedIds = checked ? new Set(mod.items.map((it) => it.id)) : new Set<string>()
        return { ...mod, selectedIds, expanded: checked || mod.expanded }
      })
    )
  }, [])

  const toggleItem = useCallback((moduleIdx: number, itemId: string, checked: boolean) => {
    setModules((prev) =>
      prev.map((mod, i) => {
        if (i !== moduleIdx) return mod
        const selectedIds = new Set(mod.selectedIds)
        if (checked) selectedIds.add(itemId)
        else selectedIds.delete(itemId)
        return { ...mod, selectedIds }
      })
    )
  }, [])

  const toggleExpand = useCallback((idx: number) => {
    setModules((prev) => prev.map((mod, i) => (i === idx ? { ...mod, expanded: !mod.expanded } : mod)))
  }, [])

  const hasSelection = modules.some((m) => m.selectedIds.size > 0)

  const handleOk = useCallback(() => {
    const selectedSources = modules
      .filter((m) => m.selectedIds.size > 0)
      .map((m) => ({
        moduleType: m.moduleType,
        items: m.items.filter((it) => m.selectedIds.has(it.id))
      }))
    if (selectedSources.length === 0) return
    onGenerate(buildCrossGeneratePromptRequest(targetModule, selectedSources))
    setOpen(false)
  }, [modules, targetModule, onGenerate])

  // 检查选中的 idea items 中是否有未设置主支路的
  const selectedIdeaModule = modules.find((m) => m.moduleType === 'idea')
  const selectedIdeaItemsWithoutMainBranch = selectedIdeaModule
    ? Array.from(selectedIdeaModule.selectedIds)
        .map((id) => ideaMainBranchStatus.find((s) => s.mapId === id))
        .filter((s) => s && !s.hasMainBranch)
    : []

  return (
    <>
      <Tooltip title={t('crossGenerate.tooltip')}>
        <TriggerButton
          ref={buttonRef}
          onClick={() => setOpen(true)}
          disabled={disabled}
          data-tour={tourId}
          $iconOnly={labelCollapsed}
          aria-label={moduleLabel}>
          <Lightning size={14} />
          {!labelCollapsed && <TriggerLabel ref={labelRef}>{moduleLabel}</TriggerLabel>}
        </TriggerButton>
      </Tooltip>

      <Modal
        title={t('crossGenerate.modalTitle')}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={handleOk}
        okText={t('crossGenerate.okText')}
        okButtonProps={{ disabled: !hasSelection }}
        width={480}>
        <ModalDesc>{t('crossGenerate.modalDesc', { target: t(MODULE_NAME_KEYS[targetModule]) })}</ModalDesc>

        {/* 主支路未设置警告 */}
        {selectedIdeaItemsWithoutMainBranch.length > 0 && (
          <Alert
            type="warning"
            showIcon
            icon={<Warning size={16} />}
            style={{ marginBottom: 12 }}
            message={
              <MainBranchWarning>
                <WarningTitle>
                  <Star size={14} weight="fill" color="#f59e0b" />
                  {t('crossGenerate.noMainBranchTitle')}
                </WarningTitle>
                <WarningList>
                  {selectedIdeaItemsWithoutMainBranch.map((s) => (
                    <WarningItem key={s!.mapId}>{s!.mapName}</WarningItem>
                  ))}
                </WarningList>
                <WarningHint>
                  {t('crossGenerate.noMainBranchHintPrefix')}
                  <MainBranchIconSmall>
                    <Star size={10} weight="fill" />
                  </MainBranchIconSmall>
                  {t('crossGenerate.noMainBranchHintSuffix')}
                </WarningHint>
              </MainBranchWarning>
            }
          />
        )}

        {modules.map((mod, idx) => (
          <ModuleBlock key={mod.moduleType}>
            <ModuleHeader onClick={() => toggleExpand(idx)}>
              <Checkbox
                checked={mod.selectedIds.size > 0 && mod.selectedIds.size === mod.items.length}
                indeterminate={mod.selectedIds.size > 0 && mod.selectedIds.size < mod.items.length}
                onChange={(e) => {
                  e.stopPropagation()
                  toggleModule(idx, e.target.checked)
                }}
                onClick={(e) => e.stopPropagation()}
              />
              <ModuleName>{t(MODULE_NAME_KEYS[mod.moduleType])}</ModuleName>
              <ItemCount>
                {mod.loading ? <Spin size="small" /> : t('crossGenerate.itemCount', { num: mod.items.length })}
              </ItemCount>
              <ExpandIcon $expanded={mod.expanded}>▸</ExpandIcon>
            </ModuleHeader>
            {mod.expanded && !mod.loading && (
              <ItemList>
                {mod.items.map((item) => {
                  const ideaStatus =
                    mod.moduleType === 'idea' ? ideaMainBranchStatus.find((s) => s.mapId === item.id) : null
                  const noMainBranch = ideaStatus ? !ideaStatus.hasMainBranch : false
                  return (
                    <ItemRow key={item.id} $warning={noMainBranch}>
                      <Checkbox
                        checked={mod.selectedIds.has(item.id)}
                        onChange={(e) => toggleItem(idx, item.id, e.target.checked)}
                      />
                      <ItemName>{item.name}</ItemName>
                      <ItemType>{item.type}</ItemType>
                      {noMainBranch && (
                        <Tooltip title={t('crossGenerate.noMainBranchTooltip')}>
                          <NoMainBranchIcon>
                            <Star size={12} color="#faad14" />
                          </NoMainBranchIcon>
                        </Tooltip>
                      )}
                    </ItemRow>
                  )
                })}
                {mod.items.length === 0 && <EmptyHint>{t('crossGenerate.noItems')}</EmptyHint>}
              </ItemList>
            )}
          </ModuleBlock>
        ))}
      </Modal>
    </>
  )
}

// ============ Styled Components ============

const TriggerButton = styled.button<{ disabled?: boolean; $iconOnly?: boolean }>`
  --cross-generate-border: var(--color-primary);
  --cross-generate-background: var(--color-primary-bg);
  --cross-generate-color: var(--color-primary);
  --cross-generate-shadow: none;
  --cross-generate-hover-background: var(--color-primary);
  --cross-generate-hover-border: var(--color-primary);
  --cross-generate-hover-color: #ffffff;

  display: inline-flex; align-items: center; justify-content: center;
  gap: ${({ $iconOnly }) => ($iconOnly ? 0 : '6px')};
  min-width: 0; min-height: 30px;
  padding: ${({ $iconOnly }) => ($iconOnly ? '4px 8px' : '4px 12px')};
  white-space: nowrap; border: 1px solid var(--cross-generate-border); border-radius: 6px;
  background: var(--cross-generate-background); box-shadow: var(--cross-generate-shadow);
  color: var(--cross-generate-color); font-size: 12px; font-weight: 600; letter-spacing: 0.01em;
  cursor: ${({ disabled }) => (disabled ? 'not-allowed' : 'pointer')};
  opacity: ${({ disabled }) => (disabled ? 0.5 : 1)};
  transition: background 0.2s ease, border-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease, transform 0.2s ease;

  svg { flex-shrink: 0; }

  [theme-mode='dark'] & {
    --cross-generate-border: rgba(34, 197, 94, 0.56);
    --cross-generate-background: linear-gradient(135deg, rgba(21, 128, 61, 0.32), rgba(22, 163, 74, 0.18));
    --cross-generate-color: #dcfce7;
    --cross-generate-shadow:
      0 10px 24px rgba(4, 120, 87, 0.18),
      inset 0 1px 0 rgba(255, 255, 255, 0.08);
    --cross-generate-hover-background: linear-gradient(135deg, rgba(22, 163, 74, 0.9), rgba(34, 197, 94, 0.82));
    --cross-generate-hover-border: rgba(74, 222, 128, 0.86);
    --cross-generate-hover-color: #f0fdf4;
  }

  &:hover:not(:disabled) {
    background: var(--cross-generate-hover-background); border-color: var(--cross-generate-hover-border);
    box-shadow: var(--cross-generate-shadow), 0 0 0 1px rgba(74, 222, 128, 0.08);
    color: var(--cross-generate-hover-color); transform: translateY(-1px);
  }

  &:focus-visible { outline: 2px solid rgba(74, 222, 128, 0.55); outline-offset: 2px; }
`

/** 被挤压时先裁剪而非换行（配合 ResizeObserver 判定收成仅图标） */
const TriggerLabel = styled.span`
  min-width: 0; overflow: hidden; white-space: nowrap;
`

const ModalDesc = styled.div`
  font-size: 13px; color: var(--color-text-2); margin-bottom: 16px;
`

const ModuleBlock = styled.div`
  border: 1px solid var(--color-border); border-radius: 8px; margin-bottom: 8px; overflow: hidden;
`

const ModuleHeader = styled.div`
  display: flex; align-items: center; gap: 8px; padding: 10px 12px; cursor: pointer;
  background: var(--color-background-soft);
  &:hover { background: var(--color-background-mute); }
`

const ModuleName = styled.span`
  font-weight: 500; font-size: 13px;
`

const ItemCount = styled.span`
  font-size: 11px; color: var(--color-text-3); margin-left: auto;
`

const ExpandIcon = styled.span<{ $expanded: boolean }>`
  font-size: 12px; transition: transform 0.2s;
  transform: rotate(${({ $expanded }) => ($expanded ? '90deg' : '0deg')});
`

const ItemList = styled.div`
  padding: 4px 12px 8px 36px;
`

const ItemRow = styled.div<{ $warning?: boolean }>`
  display: flex; align-items: center; gap: 8px; padding: 4px 0;
  ${({ $warning }) =>
    $warning &&
    `
    background: rgba(250, 173, 20, 0.08);
    margin: 0 -8px;
    padding: 4px 8px;
    border-radius: 4px;
  `}
`

const ItemName = styled.span`
  font-size: 12px; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
`

const ItemType = styled.span`
  font-size: 10px; color: var(--color-text-3); padding: 1px 6px; background: var(--color-background-soft);
  border-radius: 4px;
`

const EmptyHint = styled.div`
  font-size: 12px; color: var(--color-text-3); padding: 8px 0;
`

// 主支路警告样式
const MainBranchWarning = styled.div`
  display: flex; flex-direction: column; gap: 8px;
`

const WarningTitle = styled.div`
  display: flex; align-items: center; gap: 6px; font-weight: 500; font-size: 13px;
`

const WarningList = styled.div`
  display: flex; flex-wrap: wrap; gap: 6px; padding-left: 20px;
`

const WarningItem = styled.span`
  font-size: 12px; padding: 2px 8px; background: rgba(250, 173, 20, 0.15); border-radius: 4px;
  color: var(--color-text);
`

const WarningHint = styled.div`
  font-size: 12px; color: var(--color-text-2); line-height: 1.5;
`

const MainBranchIconSmall = styled.span`
  display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px;
  background: rgba(245, 158, 11, 0.2); border-radius: 3px; color: #f59e0b; margin: 0 2px;
  vertical-align: middle;
`

const NoMainBranchIcon = styled.span`
  display: flex; align-items: center; justify-content: center; opacity: 0.7;
`

export default CrossGenerateButton
