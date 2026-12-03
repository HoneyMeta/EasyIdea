import type { MCPResource } from '@renderer/types'
import { Collapse, Descriptions, Empty, Tag } from 'antd'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { FoldHeader, SectionHeading } from './sectionParts'

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

/** 2048 -> "2.00 KB"; a missing size reads "Unknown size". */
export function readableSize(bytes?: number): string {
  if (bytes === undefined) return 'Unknown size'
  let value = bytes
  let unit = 0
  for (; value >= 1024 && unit < UNITS.length - 1; unit++) value /= 1024
  return `${value.toFixed(2)} ${UNITS[unit]}`
}

const shortened = (text: string, limit = 100) => (text.length > limit ? `${text.substring(0, limit)}...` : text)

/** The resources tab: each resource folds open to its type, size and (text) content. */
const MCPResourcesSection = ({ resources }: { resources: MCPResource[] }) => {
  const { t } = useTranslation()
  const label = (key: string, fallback: string) => t(key) || fallback

  const facts = (resource: MCPResource) => {
    const items: { key: string; label: string; children: ReactNode }[] = []
    const add = (key: string, title: string, content: ReactNode) => items.push({ key, label: title, children: content })
    if (resource.mimeType)
      add('mime', label('settings.mcp.resources.mimeType', 'MIME Type'), <Tag color="blue">{resource.mimeType}</Tag>)
    if (resource.size !== undefined)
      add('size', label('settings.mcp.resources.size', 'Size'), readableSize(resource.size))
    if (resource.text) add('text', label('settings.mcp.resources.text', 'Text'), resource.text)
    if (resource.blob) {
      const hidden = label('settings.mcp.resources.blobInvisible', 'Binary data is not visible here.')
      add('blob', label('settings.mcp.resources.blob', 'Binary Data'), hidden)
    }
    return <Descriptions bordered column={1} size="small" items={items} />
  }

  const folds = resources.map((resource) => ({
    key: resource.uri,
    label: (
      <FoldHeader
        title={`${resource.name} (${resource.uri})`}
        description={resource.description ? shortened(resource.description) : undefined}
      />
    ),
    children: <div className="select-text px-3">{facts(resource)}</div>
  }))
  const nothing = label('settings.mcp.resources.noResourcesAvailable', 'No resources available')

  return (
    <div className="mt-2 pt-2">
      <SectionHeading>{label('settings.mcp.resources.availableResources', 'Available Resources')}</SectionHeading>
      {folds.length === 0 ? (
        <Empty description={nothing} image={Empty.PRESENTED_IMAGE_SIMPLE} />
      ) : (
        <Collapse ghost bordered={false} items={folds} />
      )}
    </div>
  )
}

export default MCPResourcesSection
