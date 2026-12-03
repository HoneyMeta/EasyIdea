import type { SelectedSkillReference } from '@renderer/types'

import type { DatahubAnnotationRegion } from './ImageAnnotateCanvas'

export const DATAHUB_FIGURE_RECREATE_SKILL_FILENAME = 'builtin-datahub-figure-recreate'

export const DATAHUB_FIGURE_RECREATE_SKILL: SelectedSkillReference = {
  filename: DATAHUB_FIGURE_RECREATE_SKILL_FILENAME,
  name: '内置 Skill · 图片转可编辑图',
  description: '在应用内嵌 draw.io 画布上把参考图片逐图元重绘为可编辑图形。'
}

function formatRegionLine(region: DatahubAnnotationRegion, index: number): string {
  const shapeLabel = region.shape === 'ellipse' ? '椭圆' : '矩形'
  const position = [
    `x=${(region.x * 100).toFixed(1)}%`,
    `y=${(region.y * 100).toFixed(1)}%`,
    `w=${(region.width * 100).toFixed(1)}%`,
    `h=${(region.height * 100).toFixed(1)}%`
  ].join(' ')
  const note = region.note.trim() || '（用户未填写文字说明，请结合圈选位置的图像内容判断需要修改什么）'
  return `${index + 1}. [${shapeLabel} ${position}] ${note}`
}

/**
 * 附件图片在发送前会被缩小；若对话过长触发 OpenCode 自动压缩，历史里的图片附件还会被移除。
 * 给出磁盘上的原图路径，模型看不到附件时可以用 read 工具直接读取。
 */
function formatSourceImagePathLine(label: string, imagePath?: string): string {
  const normalized = String(imagePath || '').trim()
  if (!normalized || /^(data|https?):/i.test(normalized)) {
    return ''
  }

  return `${label}：${normalized}（附件看不到或已被移除时，用 read 工具读取该文件）`
}

/** AI 改图（圈选批注）发给助手的指令文本；附件为 [原图, 标注图]。 */
export function buildDatahubAnnotatedEditPrompt(params: {
  itemId: string
  regions: DatahubAnnotationRegion[]
  sourceImagePath?: string
}): string {
  const sourceImageLine = formatSourceImagePathLine('当前原图文件', params.sourceImagePath)
  return [
    `请对当前 DataHub 条目（itemId=${params.itemId}）的最终图片执行 AI 改图。`,
    '附件第一张是当前原图，第二张是带红色圈选和编号的标注图；编号与下方修改要求一一对应。',
    ...(sourceImageLine ? [sourceImageLine] : []),
    '各编号区域的修改要求（坐标为相对原图的百分比，左上角为原点）：',
    ...params.regions.map(formatRegionLine),
    '',
    '要求：',
    '- 使用 easyidea-domain_datahub_image_edit，sourceItemId 与 targetItemId 都用当前条目，saveMode="replace_item"。',
    '- 只修改圈选区域对应的内容，未圈选区域保持与原图一致（布局、配色、文字、比例都不要变动）。',
    '- 最终图片中不要保留红色圈选框和编号标记。'
  ].join('\n')
}

/** 「转为可编辑图」发给助手的指令文本；附件为当前主图。 */
export function buildDatahubCanvasConvertPrompt(params: {
  itemId: string
  name: string
  diagramXmlPath: string
  referenceImagePath?: string
}): string {
  const referenceImageLine = formatSourceImagePathLine('参考图片文件', params.referenceImagePath)
  return [
    `请把当前 DataHub 条目（itemId=${params.itemId}，名称「${params.name || '未命名图表'}」）的最终图片转换为可编辑的 draw.io 图形。`,
    '附件是需要重绘的参考图片。',
    ...(referenceImageLine ? [referenceImageLine] : []),
    '',
    '执行要求：',
    '- 使用 easyidea-domain_datahub_canvas_* 工具组在应用内嵌画布上逐图元重绘：先 datahub_canvas_status 了解现状，再用 datahub_canvas_draw 分批绘制（每批不超过约 20 个操作，step_delay_ms 建议 300-800），用户会在编辑页画布上实时看到每个图元出现。',
    '- 忠实还原参考图的布局、结构、文字与配色；文字必须是文本图元（shape:"text" 或形状 label），箭头必须是 edge 连接线，不要把整图作为一张位图贴入。',
    '- 参考图中无法矢量化的局部插画（人物、器官、细胞、花朵、设备、照片等）必须用 image 操作保留：给出相对参考图的归一化 crop 区域，系统会自动裁剪贴入画布对应位置；不要用抽象方块替代，也不要丢弃。crop 框宁可四周多留一点纯背景余量（系统会自动收边裁掉），但绝不能把相邻的文字、箭头或其他图元圈进来——自动收边只能去掉纯背景，去不掉误圈的内容。',
    '- 动手前先定一个固定画布尺寸 W×H，crop 坐标与图元坐标共用同一映射（x_canvas = x_norm × W），按区域逐块绘制。',
    '- 每完成一个逻辑区块调用 datahub_canvas_audit（传 pageWidth=W、pageHeight=H）与 datahub_canvas_snapshot，用 read 工具查看审阅图并与参考图对比；audit 的 hard 发现（文字溢出、箭头扎进无关图形、连线穿过图形、越界）必须用 update 操作修正，每个区块最多修 2 轮，仍未解决的在最后说明。',
    `- 全部绘制并自检通过后，调用 easyidea-domain_datahub_update_item，参数 {"itemId":"${params.itemId}","editorType":"drawio","diagramXmlPath":"${params.diagramXmlPath}"}，系统会自动生成预览图并对齐画布同步版本。`,
    '- 最后简要说明重绘了哪些部分、哪些以裁剪贴图保留、最后一次 audit 结果，以及与原图不一致的取舍。'
  ].join('\n')
}

/** 主图更新后同步画布的指令文本；附件为最新主图。 */
export function buildDatahubCanvasSyncPrompt(params: {
  itemId: string
  diagramXmlPath: string
  referenceImagePath?: string
}): string {
  const referenceImageLine = formatSourceImagePathLine('最新主图文件', params.referenceImagePath)
  return [
    `当前 DataHub 条目（itemId=${params.itemId}）的最终图片已经更新（AI 改图或用户上传），可编辑画布内容已落后。`,
    '附件是最新的主图。请对比现有画布内容，只把发生变化的区域同步到画布上，未变化的图元保持原样。',
    ...(referenceImageLine ? [referenceImageLine] : []),
    '',
    '执行要求：',
    '- 先用 easyidea-domain_datahub_canvas_inspect 盘点现有图元，再用 datahub_canvas_draw 的 update/shape/edge/image 操作增量修改（image 可从最新主图按归一化 crop 裁剪贴入新插画）；不要 clear 重画，不确定的差异先向用户确认。',
    '- 修改后用 datahub_canvas_audit + datahub_canvas_snapshot 自检，audit 的 hard 发现先修正。',
    `- 完成后调用 easyidea-domain_datahub_update_item 更新 {"itemId":"${params.itemId}","editorType":"drawio","diagramXmlPath":"${params.diagramXmlPath}"}，刷新预览并对齐版本。`
  ].join('\n')
}
