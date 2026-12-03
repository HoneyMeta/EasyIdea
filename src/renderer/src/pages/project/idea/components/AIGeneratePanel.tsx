/**
 * AI Generation Panel - 只负责选择研究任务并转交给右侧通用 AI 助手。
 */
import {
  ArrowsClockwise,
  BookOpen,
  Brain,
  CaretDown,
  CaretRight,
  GitBranch,
  Lightbulb,
  Lightning,
  MapTrifold,
  RocketLaunch,
  Sparkle,
  X
} from '@phosphor-icons/react'
import { Button, message, Tooltip } from 'antd'
import type { FC, ReactElement } from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

export interface GenerateOptions {
  mode:
    | 'expand'
    | 'brainstorm'
    | 'paper_create'
    | 'deep_research'
    | 'combine_nodes'
    | 'compare_nodes'
    | 'restructure'
    | 'plan'
    | 'revise'
    | 'interpret_literature'
  depth: number
  count: number
  context?: string
  autoMode?: boolean
  autoExtractReferences?: boolean
  referenceId?: string
  referenceIds?: string[]
}

type GenerateMode = GenerateOptions['mode']
export type ReferenceBackedGenerateMode = Extract<
  GenerateMode,
  'interpret_literature' | 'paper_create' | 'deep_research'
>

type ModeOption = {
  id: GenerateMode
  icon: ReactElement
  label: string
  tooltip: string
}

type ModeCategory = {
  category: string
  categoryTooltip: string
  modes: ModeOption[]
}

const SINGLE_NODE_MODES: GenerateMode[] = ['expand', 'brainstorm']
const MULTI_NODE_MODES: GenerateMode[] = ['combine_nodes', 'compare_nodes']

export interface AIGeneratePanelProps {
  selectedNodeLabel?: string
  selectedNodeId?: string
  selectedNodeCount?: number
  onGenerate: (options: GenerateOptions) => Promise<boolean | void>
  onGenerateFromReferences?: (mode: ReferenceBackedGenerateMode) => Promise<boolean | void> | boolean | void
  onStartFullProcessResearch?: () => Promise<void> | void
  generating: boolean
  onClose?: () => void
  hasAnnotations?: boolean
  hasMainBranch?: boolean
  hasReferences?: boolean
}

export const AIGeneratePanel: FC<AIGeneratePanelProps> = ({
  selectedNodeLabel,
  selectedNodeId,
  selectedNodeCount = 0,
  onGenerate,
  onGenerateFromReferences,
  onStartFullProcessResearch,
  generating,
  onClose,
  hasAnnotations,
  hasMainBranch,
  hasReferences
}) => {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(true)
  const [mode, setMode] = useState<GenerateMode>('expand')
  const isMultiSelect = selectedNodeCount > 1

  const isSelectionCompatible = useCallback(
    (targetMode: GenerateMode) => {
      if (MULTI_NODE_MODES.includes(targetMode)) {
        return isMultiSelect
      }
      if (SINGLE_NODE_MODES.includes(targetMode)) {
        return !isMultiSelect
      }
      return true
    },
    [isMultiSelect]
  )

  const isModeDisabled = useCallback(
    (targetMode: GenerateMode) => generating || !isSelectionCompatible(targetMode),
    [generating, isSelectionCompatible]
  )

  const modeLabels: Record<GenerateMode, string> = {
    expand: t('idea.aiPanel.mode.expand'),
    brainstorm: t('idea.aiPanel.mode.brainstorm'),
    paper_create: t('idea.aiPanel.mode.paperCreate'),
    deep_research: t('idea.aiPanel.mode.deepResearch'),
    combine_nodes: t('idea.aiPanel.mode.combineNodes'),
    compare_nodes: t('idea.aiPanel.mode.compareNodes'),
    restructure: t('idea.aiPanel.mode.restructure'),
    plan: t('idea.aiPanel.mode.plan'),
    revise: t('idea.aiPanel.mode.revise'),
    interpret_literature: t('idea.aiPanel.mode.interpretLiterature')
  }

  const modeTooltips: Record<GenerateMode, string> = {
    expand: t('idea.aiPanel.tooltip.expand'),
    brainstorm: t('idea.aiPanel.tooltip.brainstorm'),
    paper_create: t('idea.aiPanel.tooltip.paperCreate'),
    deep_research: t('idea.aiPanel.tooltip.deepResearch'),
    combine_nodes: t('idea.aiPanel.tooltip.combineNodes'),
    compare_nodes: t('idea.aiPanel.tooltip.compareNodes'),
    restructure: t('idea.aiPanel.tooltip.restructure'),
    plan: t('idea.aiPanel.tooltip.plan'),
    revise: t('idea.aiPanel.tooltip.revise'),
    interpret_literature: t('idea.aiPanel.tooltip.interpretLiterature')
  }

  const referenceModeTooltips: Record<ReferenceBackedGenerateMode, string> = {
    interpret_literature: modeTooltips.interpret_literature,
    paper_create: t('idea.aiPanel.refTooltip.paperCreate'),
    deep_research: t('idea.aiPanel.refTooltip.deepResearch')
  }

  const generateButtonLabels: Record<GenerateMode, string> = {
    expand: t('idea.aiPanel.button.expand'),
    brainstorm: t('idea.aiPanel.button.brainstorm'),
    paper_create: t('idea.aiPanel.button.paperCreate'),
    deep_research: t('idea.aiPanel.button.deepResearch'),
    combine_nodes: t('idea.aiPanel.button.combineNodes'),
    compare_nodes: t('idea.aiPanel.button.compareNodes'),
    restructure: t('idea.aiPanel.button.restructure'),
    plan: t('idea.aiPanel.button.plan'),
    revise: t('idea.aiPanel.button.revise'),
    interpret_literature: t('idea.aiPanel.button.interpretLiterature')
  }

  const modeCategories: ModeCategory[] = [
    {
      category: t('idea.aiPanel.category.directions'),
      categoryTooltip: t('idea.aiPanel.categoryTooltip.directions'),
      modes: [
        {
          id: 'expand',
          icon: <GitBranch size={14} />,
          label: modeLabels.expand,
          tooltip: modeTooltips.expand
        },
        {
          id: 'brainstorm',
          icon: <Lightbulb size={14} />,
          label: modeLabels.brainstorm,
          tooltip: modeTooltips.brainstorm
        }
      ]
    },
    {
      category: t('idea.aiPanel.category.innovation'),
      categoryTooltip: t('idea.aiPanel.categoryTooltip.innovation'),
      modes: [
        {
          id: 'paper_create',
          icon: <Lightning size={14} />,
          label: modeLabels.paper_create,
          tooltip: modeTooltips.paper_create
        },
        {
          id: 'deep_research',
          icon: <Brain size={14} />,
          label: modeLabels.deep_research,
          tooltip: modeTooltips.deep_research
        }
      ]
    },
    {
      category: t('idea.aiPanel.category.multiNode'),
      categoryTooltip: t('idea.aiPanel.categoryTooltip.multiNode'),
      modes: [
        {
          id: 'combine_nodes',
          icon: <MapTrifold size={14} />,
          label: modeLabels.combine_nodes,
          tooltip: modeTooltips.combine_nodes
        },
        {
          id: 'compare_nodes',
          icon: <ArrowsClockwise size={14} />,
          label: modeLabels.compare_nodes,
          tooltip: modeTooltips.compare_nodes
        }
      ]
    }
  ]

  useEffect(() => {
    if (isSelectionCompatible(mode)) {
      return
    }
    setMode(isMultiSelect ? 'combine_nodes' : 'expand')
  }, [isMultiSelect, isSelectionCompatible, mode])

  const handleGenerate = useCallback(async () => {
    if (!selectedNodeId) {
      message.warning(t('idea.aiPanel.warnSelectNode'))
      return
    }
    if (generating) {
      return
    }
    if (!isSelectionCompatible(mode)) {
      message.warning(
        MULTI_NODE_MODES.includes(mode) ? t('idea.aiPanel.warnMultiSelect') : t('idea.aiPanel.warnSingleNodeOnly')
      )
      return
    }
    if (mode === 'revise' && !hasAnnotations) {
      message.warning(t('idea.aiPanel.warnNeedAnnotation'))
      return
    }
    if (mode === 'restructure' && !hasMainBranch) {
      message.warning(t('idea.aiPanel.warnNeedMainBranch'))
      return
    }
    if (mode === 'interpret_literature' && !hasReferences) {
      message.warning(t('idea.aiPanel.warnNoReferences'))
      return
    }

    await onGenerate({
      mode,
      depth: 1,
      count: mode === 'expand' || mode === 'brainstorm' ? 3 : 0,
      autoMode: true,
      autoExtractReferences: mode === 'plan'
    })
  }, [
    generating,
    hasAnnotations,
    hasMainBranch,
    hasReferences,
    isSelectionCompatible,
    mode,
    onGenerate,
    selectedNodeId
  ])

  const handleGenerateFromReferences = useCallback(
    async (targetMode: ReferenceBackedGenerateMode) => {
      if (!selectedNodeId) {
        message.warning(t('idea.aiPanel.warnSelectNode'))
        return
      }
      if (generating) {
        return
      }

      await onGenerateFromReferences?.(targetMode)
    },
    [generating, onGenerateFromReferences, selectedNodeId]
  )

  return (
    <Container>
      <Header>
        <HeaderLeft onClick={() => setExpanded(!expanded)}>
          <Sparkle size={16} />
          <span>{t('idea.aiGenerate', 'AI生成')}</span>
          {expanded ? <CaretDown size={14} /> : <CaretRight size={14} />}
        </HeaderLeft>
        {onClose && (
          <CloseButton onClick={onClose}>
            <X size={14} />
          </CloseButton>
        )}
      </Header>

      {expanded && (
        <Content>
          {selectedNodeLabel ? (
            <SelectedNode>
              <span>{t('idea.selectedNode', '选中节点')}:</span>
              <NodeLabel>
                {isMultiSelect
                  ? t('idea.aiPanel.selectedMulti', { count: selectedNodeCount, label: selectedNodeLabel })
                  : selectedNodeLabel}
              </NodeLabel>
            </SelectedNode>
          ) : (
            <NoSelection>{t('idea.selectNodeFirst', '先在左侧导图中点击一个节点，再选择生成方式')}</NoSelection>
          )}

          {isMultiSelect ? (
            <MultiSelectHint>{t('idea.aiPanel.multiSelectHint')}</MultiSelectHint>
          ) : (
            <MultiSelectHint $subtle>{t('idea.aiPanel.multiSelectHintSubtle')}</MultiSelectHint>
          )}

          <Section data-tour="idea-mode-panel">
            <SectionTitle>{t('idea.generationMode', '生成模式')}</SectionTitle>
            {modeCategories.map((cat) => (
              <ModeCategory key={cat.category}>
                <Tooltip title={cat.categoryTooltip} placement="right" mouseEnterDelay={0.3}>
                  <CategoryLabel>{cat.category}</CategoryLabel>
                </Tooltip>
                <ModeGrid>
                  {cat.modes.map((m) => (
                    <Tooltip key={m.id} title={m.tooltip} placement="bottom" mouseEnterDelay={0.3}>
                      <ModeButton
                        $active={mode === m.id}
                        onClick={() => setMode(m.id)}
                        disabled={isModeDisabled(m.id)}
                        data-tour={
                          m.id === 'expand'
                            ? 'idea-mode-expand'
                            : m.id === 'brainstorm'
                              ? 'idea-mode-brainstorm'
                              : m.id === 'paper_create'
                                ? 'idea-mode-paper-create'
                                : m.id === 'deep_research'
                                  ? 'idea-mode-deep-research'
                                  : undefined
                        }>
                        {m.icon}
                        <span>{m.label}</span>
                      </ModeButton>
                    </Tooltip>
                  ))}
                </ModeGrid>
              </ModeCategory>
            ))}
          </Section>

          <Section>
            <SectionTitle>{t('idea.aiPanel.literatureTitle')}</SectionTitle>
            <Tooltip title={referenceModeTooltips.interpret_literature} placement="top" mouseEnterDelay={0.3}>
              <LiteratureActionButton
                icon={<BookOpen size={14} />}
                onClick={() => handleGenerateFromReferences('interpret_literature')}
                disabled={!selectedNodeId || generating}
                block>
                {t('idea.aiPanel.litGenerateMap')}
              </LiteratureActionButton>
            </Tooltip>
            <Tooltip title={referenceModeTooltips.paper_create} placement="top" mouseEnterDelay={0.3}>
              <LiteratureActionButton
                icon={<Lightning size={14} />}
                onClick={() => handleGenerateFromReferences('paper_create')}
                disabled={!selectedNodeId || generating}
                block>
                {t('idea.aiPanel.litCreatePaper')}
              </LiteratureActionButton>
            </Tooltip>
            <Tooltip title={referenceModeTooltips.deep_research} placement="top" mouseEnterDelay={0.3}>
              <LiteratureActionButton
                icon={<Brain size={14} />}
                onClick={() => handleGenerateFromReferences('deep_research')}
                disabled={!selectedNodeId || generating}
                block>
                {t('idea.aiPanel.litDeepResearch')}
              </LiteratureActionButton>
            </Tooltip>
            <Tooltip title={t('idea.aiPanel.fullProcessTooltip')} placement="top" mouseEnterDelay={0.3}>
              <LiteratureActionButton
                icon={<RocketLaunch size={14} />}
                onClick={() => onStartFullProcessResearch?.()}
                disabled={generating || !onStartFullProcessResearch}
                block>
                {t('idea.aiPanel.fullProcess')}
              </LiteratureActionButton>
            </Tooltip>
          </Section>

          <Button
            type="primary"
            icon={<Brain size={14} />}
            onClick={handleGenerate}
            disabled={
              !selectedNodeId ||
              generating ||
              !isSelectionCompatible(mode) ||
              (mode === 'interpret_literature' && !hasReferences)
            }
            data-tour="idea-generate-btn"
            block>
            {generating ? t('idea.aiPanel.processing') : generateButtonLabels[mode]}
          </Button>
        </Content>
      )}
    </Container>
  )
}

const Container = styled.div`
  border: 0.5px solid var(--color-border); border-radius: 8px; background: var(--color-background);
  overflow: hidden; display: flex; flex-direction: column; max-height: 100%;
`

const Header = styled.div`
  display: flex; align-items: center; justify-content: space-between; padding: 10px 12px;
`

const HeaderLeft = styled.div`
  display: flex; align-items: center; gap: 8px; font-weight: 500; cursor: pointer; flex: 1;
  &:hover { opacity: 0.8; }
`

const CloseButton = styled.button`
  display: flex; align-items: center; justify-content: center; width: 24px; height: 24px; border: none;
  border-radius: 4px; background: transparent; color: var(--color-text-3); cursor: pointer;
  &:hover { background: var(--color-background-soft); color: var(--color-text); }
`

const Content = styled.div`
  padding: 0 12px 12px; display: flex; flex-direction: column; gap: 12px; overflow-y: auto; min-height: 0;
`

const SelectedNode = styled.div`
  padding: 8px 10px; background: var(--color-primary-bg); border-radius: 6px; font-size: 12px; display: flex;
  align-items: center; gap: 6px;
`

const NodeLabel = styled.span`
  font-weight: 500; color: var(--color-primary);
`

const NoSelection = styled.div`
  padding: 8px 10px; background: var(--color-background-soft); border-radius: 6px; font-size: 12px;
  color: var(--color-text-3); text-align: center;
`

const MultiSelectHint = styled.div<{ $subtle?: boolean }>`
  padding: 9px 11px; border-radius: 8px;
  background: ${({ $subtle }) => ($subtle ? 'var(--color-background-soft)' : 'rgba(245, 158, 11, 0.08)')};
  border: 1px solid ${({ $subtle }) => ($subtle ? 'var(--color-border)' : 'rgba(245, 158, 11, 0.18)')};
  color: ${({ $subtle }) => ($subtle ? 'var(--color-text-3)' : '#b45309')};
  font-size: 12px; line-height: 1.5;
`

const Section = styled.div`
  display: flex; flex-direction: column; gap: 8px;
`

const SectionTitle = styled.div`
  font-size: 12px; font-weight: 500; color: var(--color-text-2); display: flex; align-items: center; gap: 6px;
`

const ModeGrid = styled.div`
  display: grid; grid-template-columns: 1fr 1fr; gap: 6px;
`

const ModeCategory = styled.div`
  display: flex; flex-direction: column; gap: 4px;
`

const CategoryLabel = styled.div`
  font-size: 11px; font-weight: 600; color: var(--color-text-3); padding: 2px 0; user-select: none;
`

const ModeButton = styled.button<{ $active: boolean }>`
  display: flex; align-items: center; gap: 6px; min-height: 38px; padding: 8px 10px;
  border: 1px solid ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-border)')};
  border-radius: 6px;
  background: ${({ $active }) => ($active ? 'var(--color-primary-bg)' : 'transparent')};
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text)')};
  font-size: 12px; line-height: 1.35; text-align: left; cursor: pointer; transition: all 0.2s;
  span { min-width: 0; }
  svg { flex-shrink: 0; }
  &:hover:not(:disabled) { border-color: var(--color-primary); }
  &:disabled { opacity: 0.45; cursor: not-allowed; }
`

const LiteratureActionButton = styled(Button)`
  justify-content: flex-start; height: 36px; border-radius: 6px; text-align: left; color: var(--color-text);
  border-color: var(--color-border);
`

export default AIGeneratePanel
