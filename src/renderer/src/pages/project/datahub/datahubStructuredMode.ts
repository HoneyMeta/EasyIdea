import type { DatahubItem } from '@renderer/types/easyidea'

export interface BuildDatahubStructuredCanvasPromptOptions {
  itemId?: string | null
  name?: string | null
  itemType?: DatahubItem['type'] | string | null
  itemTypeLabel?: string | null
  description?: string | null
  projectDataPath?: string | null
  diagramXmlPath?: string | null
}

export function buildDatahubStructuredCanvasPrompt(options: BuildDatahubStructuredCanvasPromptOptions): string {
  const itemId = String(options.itemId || '').trim()
  const name = String(options.name || '').trim() || '未命名图表'
  const itemType = String(options.itemType || '').trim() || 'chart'
  const itemTypeLabel = String(options.itemTypeLabel || '').trim()
  const description = String(options.description || '').trim()
  const projectDataPath = String(options.projectDataPath || '').trim()
  const diagramXmlPath = String(
    options.diagramXmlPath || (projectDataPath && itemId ? `${projectDataPath}/datahub/${itemId}/diagram.drawio` : '')
  ).trim()

  const lines = [
    '## 当前 DataHub 结构化编辑上下文',
    itemId ? `- itemId: ${itemId}` : '- 当前没有明确 itemId；如果用户要求改已有图，请先问清楚要修改哪个 DataHub 条目。',
    `- name: ${name}`,
    itemTypeLabel ? `- type: ${itemType}（${itemTypeLabel}）` : `- type: ${itemType}`,
    description ? `- description: ${description}` : '',
    projectDataPath ? `- projectDataPath: ${projectDataPath}` : '',
    diagramXmlPath ? `- 当前 draw.io XML 目标路径: ${diagramXmlPath}` : '',
    '',
    '## 结构化 draw.io 写回规则',
    '- 当前左侧是结构化编辑画布。用户要求生成/更新结构图、流程图、框架图、架构图、综述结构图、可编辑图时，完成条件是写入有效 draw.io XML，并让当前条目的 diagramXmlPath 指向该 XML。',
    '- 开始修改前先调用 easyidea-domain_datahub_get_item 读取当前条目，确认 diagramXmlPath、previewSvgPath、renderedImagePath 和已有资源。',
    diagramXmlPath
      ? `- 新建或重写当前画布时，优先把完整 <mxfile> draw.io XML 写到 ${diagramXmlPath}。`
      : '- 新建或重写当前画布时，先确定当前 itemId 和项目 datahub 目录，再把完整 <mxfile> draw.io XML 写到该条目的 diagram.drawio。',
    '- 写入 XML 后必须调用 easyidea-domain_datahub_update_item，至少传 itemId、editorType:"drawio"、diagramXmlPath。该工具返回非空 diagramXmlPath 后，左侧画布才会加载新内容。',
    '- easyidea-domain_datahub_render_svg_png 只更新 preview.svg/final.png 和预览图路径，不更新 diagramXmlPath，也不会把内容放进左侧 draw.io 白板；结构化编辑任务不能只调用它后宣称已写回当前图表。',
    '- 最终回复前检查最后一次工具结果：如果没有非空 diagramXmlPath，不能说“已写回当前图表/画布”，只能说明生成了预览但尚未更新结构化画布。'
  ].filter(Boolean)

  return lines.join('\n')
}
