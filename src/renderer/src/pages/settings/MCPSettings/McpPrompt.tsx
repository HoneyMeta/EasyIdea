import type { MCPPrompt } from '@renderer/types'
import { Collapse, Descriptions, Empty, Typography } from 'antd'
import { useTranslation } from 'react-i18next'

import { FoldHeader, note, ParameterName, SectionHeading } from './sectionParts'

/** The arguments of one prompt, or nothing when it takes none. */
function ArgumentTable({ prompt }: { prompt: MCPPrompt }) {
  const { t } = useTranslation()
  const list = prompt.arguments ?? []
  if (list.length === 0) return null
  const heading = t('settings.mcp.tools.inputSchema.label')
  const items = list.map((argument, at) => ({
    key: at,
    label: <ParameterName name={argument.name} required={argument.required} />,
    children: <div className="flex flex-col">{argument.description ? note(argument.description) : null}</div>
  }))
  return (
    <div className="mt-3">
      <Typography.Title level={5}>{heading}:</Typography.Title>
      <Descriptions bordered column={1} size="small" items={items} style={{ marginTop: 8 }} />
    </div>
  )
}

/** The prompts tab: each prompt folds open to show its arguments. */
const MCPPromptsSection = ({ prompts }: { prompts: MCPPrompt[] }) => {
  const { t } = useTranslation()
  const folds = prompts.map((prompt) => ({
    key: prompt.id || prompt.name,
    label: <FoldHeader title={prompt.name} description={prompt.description} />,
    children: (
      <div className="select-text px-3">
        <ArgumentTable prompt={prompt} />
      </div>
    )
  }))
  return (
    <div className="mt-2 pt-2">
      <SectionHeading>{t('settings.mcp.prompts.availablePrompts')}</SectionHeading>
      {folds.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('settings.mcp.prompts.noPromptsAvailable')} />
      ) : (
        <Collapse ghost bordered={false} items={folds} />
      )}
    </div>
  )
}

export default MCPPromptsSection
