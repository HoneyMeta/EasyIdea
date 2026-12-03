import { BUILTIN_REPORT_IMAGE_PPT_SKILL_FILENAME } from '@renderer/services/BuiltInSkillService'
import type { SelectedSkillReference } from '@renderer/types/plugin'

export const REPORT_IMAGE_PPT_WORKFLOW_SKILL: SelectedSkillReference = {
  filename: BUILTIN_REPORT_IMAGE_PPT_SKILL_FILENAME,
  name: '内置 Skill · 生图式 PPT',
  description: '为一秒报告提供逐页生图、风格参考链和图片化 PPT 质量控制工作流。'
}

export function buildReportImagePptModeContextPrompt(options: {
  activeItemId?: string | null
  activeItemTitle?: string | null
  projectName?: string | null
  selectedSlideIndex?: number | null
  selectedStyleLabel?: string | null
  slideCount?: number
}): string {
  const contextLines = [
    options.projectName?.trim() ? `- 当前项目：${options.projectName.trim()}` : '',
    options.activeItemTitle?.trim() ? `- 当前报告：${options.activeItemTitle.trim()}` : '',
    options.activeItemId?.trim() ? `- 报告 itemId：${options.activeItemId.trim()}` : '',
    options.selectedStyleLabel?.trim() ? `- 当前报告风格：${options.selectedStyleLabel.trim()}` : '',
    typeof options.slideCount === 'number' ? `- 当前页数：${options.slideCount}` : '',
    typeof options.selectedSlideIndex === 'number' && options.selectedSlideIndex >= 0
      ? `- 当前选中页：第 ${options.selectedSlideIndex + 1} 页`
      : ''
  ].filter(Boolean)

  return [
    '## AI 生图 PPT 开关',
    '- 当前一秒报告右侧通用 AI 助手已开启“AI 生图 PPT”开关。',
    '- 这表示用户鼓励你在创建或重做 PPT 时，直接采用图片化/主视觉驱动的路线，而不是默认只做可编辑 HTML 卡片页。',
    '- 适合生图的页面包括封面、章节页、概念页、方法主视觉页、机制示意页和视觉转场页；精确统计图、公式、表格和需要后续逐字编辑的内容仍应保持 HTML/SVG/table/chart 可编辑。',
    '- 生图资产必须写入真实报告：用 datahub_image_generate / datahub_image_edit 得到 imagePath 后，将图片以 <img> 嵌入 1280x720 HTML slide，再调用 report_save_html_slide / report_replace_slide / report_save_html_deck 落库。',
    '- 多页生图要顺序生成并保持视觉参考链：第 1 页建立视觉语言，后续页在 promptPlan.reference_transfer_rule 中引用上一页视觉特征或上一张图，保持配色、字体感、密度和构图一致。',
    '- 默认把图内文字控制为短标签；标题、页码、少量说明和备注优先放在 HTML / speaker notes 中，避免图片模型生成大段文字。',
    '- 保存后必须调用 report_get_slides 或 report_get_slide_details 校验真实入库结果；需要导出时再 report_validate_html_deck 与 report_export_deck。',
    contextLines.length > 0 ? ['## 当前报告上下文', ...contextLines].join('\n') : ''
  ]
    .filter(Boolean)
    .join('\n\n')
}
