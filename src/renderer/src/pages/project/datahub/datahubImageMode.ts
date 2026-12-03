import {
  DATAHUB_IMAGE_MODE_AUTO_VALUE,
  type DatahubImageModeSettings,
  DEFAULT_DATAHUB_IMAGE_MODE_SETTINGS
} from '@renderer/store/datahubAi'
import type { SelectedSkillReference } from '@renderer/types'
import type { DatahubItem } from '@renderer/types/easyidea'

export const DATAHUB_IMAGE_WORKFLOW_SKILL_FILENAME = 'builtin-datahub-image-workflow'

export const DATAHUB_IMAGE_WORKFLOW_SKILL: SelectedSkillReference = {
  filename: DATAHUB_IMAGE_WORKFLOW_SKILL_FILENAME,
  name: '内置 Skill · 图表生图改图',
  description: '为 DataHub 提供学术示意图生图与改图工作流。'
}

const IMAGE_REQUEST_KEYWORDS = [
  '生图',
  '改图',
  '润色',
  '高清',
  '放大',
  '重绘',
  '海报化',
  '配色',
  '重做',
  'poster',
  'restyle',
  'recolor',
  'redraw',
  'upscale',
  'refine image',
  'edit image',
  'generate image',
  'image edit',
  'image generation'
]

const IMAGE_EDIT_REQUEST_KEYWORDS = [
  '改图',
  '润色',
  '高清',
  '放大',
  '重绘',
  '海报化',
  '配色',
  '重做',
  'restyle',
  'recolor',
  'redraw',
  'upscale',
  'refine image',
  'edit image',
  'image edit'
]

const IMAGE_GENERATION_REQUEST_KEYWORDS = [
  '生图',
  '生成',
  '出一张',
  '画一个',
  '画一张',
  'create image',
  'generate image',
  'create a figure',
  'generate a figure',
  'make an image'
]

const FIGURE_REQUEST_KEYWORDS = [
  '示意图',
  '方法图',
  '框架图',
  '流程图',
  '论文图',
  '学术图',
  '架构图',
  'pipeline',
  'schematic',
  'framework',
  'method figure',
  'paper figure',
  'workflow figure'
]

const STRUCTURED_REQUEST_KEYWORDS = [
  'draw.io',
  'plotly',
  '结构化',
  '可编辑',
  '画布',
  'canvas',
  'xml',
  'diagram xml',
  'edit_diagram',
  'display_diagram'
]

const IMAGE_PROMPT_PREFIX = [
  '你现在处于 EasyIdea DataHub 的 AI 生图/改图模式。',
  '你的任务是输出一张 publication-ready 的学术图片，用于论文中的图表模块。',
  '如果附带参考图，请优先保留其结构、语义、布局和关键信息，仅根据用户要求做整图级改图、润色、高清放大或风格统一。',
  '如果没有参考图，则根据用户描述直接生成适合论文展示的学术示意图。',
  '新建或重做示意图、框架图、结构图、流程图、架构图、机制图等非数值论文图时，默认产出最终图片，不要只保存 draw.io、SVG 或 Plotly 结构化预览。',
  '如果用户没有选中条目、没有给出研究对象、图要表达的结论或目标风格，请先问 1 个最关键的澄清问题，不要急着调用工具。',
  '避免卡通风、霓虹色和营销海报风；默认采用学术论文常见的克制配色、清晰标注和高可读性布局。'
].join('\n')

const IMAGE_SETTING_LABELS: Record<keyof DatahubImageModeSettings, string> = {
  style: '风格',
  tone: '色调',
  complexity: '复杂度',
  illustrationRichness: '图例/小配图丰富度'
}

const IMAGE_SETTING_PRESET_LABELS: Record<string, string> = {
  ai_auto: 'AI 自行决定',
  cvpr: 'CVPR 顶刊风格',
  nature: 'Nature / Science 科研插图风格',
  ieee: 'IEEE 论文图风格',
  medical: '医学机制图风格',
  blue_green: '清爽蓝绿',
  restrained: '低饱和论文配色',
  grayscale_accent: '黑白灰 + 强调色',
  warm_academic: '暖色学术配色',
  concise: '简洁',
  balanced: '中等',
  complex_clear: '复杂但清晰',
  sparse: '克制',
  moderate_illustration: '适中',
  rich: '丰富',
  custom: '用户自定义'
}

interface BuildDatahubDraftPromptOptions {
  itemType: DatahubItem['type']
  locale?: string
  preferImageOutput?: boolean
}

export function buildDatahubDraftPrompt(options: BuildDatahubDraftPromptOptions): string {
  const { itemType, locale, preferImageOutput = false } = options
  const normalizedLocale = String(locale || '').toLowerCase()
  const isChinese = normalizedLocale.startsWith('zh')

  if (isChinese) {
    if (itemType === 'chart') {
      return '请结合当前数据和引用，在画布中生成一张适合论文展示的统计图表初稿。优先保证数值真实、坐标和图例清晰、配色克制，并保留后续可编辑性。'
    }

    if (itemType === 'table') {
      return '请结合当前数据和引用，在画布中生成一张适合论文展示的结构化表格或矩阵图初稿。请突出关键对比项，保证标题、分组和标注清晰，并保留后续可编辑性。'
    }

    if (preferImageOutput) {
      return '请结合当前数据和引用，生成一张适合论文展示的学术示意图初稿，并优先输出最终图片。若已有参考图，请尽量保留原有布局、语义和结构层次，只做学术化润色、风格统一、清晰度提升和标注优化。'
    }

    return '请结合当前数据和引用，在画布中生成一张适合论文展示的流程图、框架图或系统示意图初稿。请保持结构清晰、标注准确，并尽量保留后续可编辑性。'
  }

  if (itemType === 'chart') {
    return 'Please create a publication-ready chart draft on the editable canvas using the current data and citations. Preserve numerical fidelity, keep labels and legends clear, and use a restrained academic style.'
  }

  if (itemType === 'table') {
    return 'Please create a publication-ready table or matrix draft on the editable canvas using the current data and citations. Highlight key comparisons, keep grouping and labels clear, and preserve editability.'
  }

  if (preferImageOutput) {
    return 'Please create a publication-ready academic figure draft and prioritize final image output. If a reference image already exists, preserve its layout, semantics, and hierarchy as much as possible while improving clarity, labels, and academic styling.'
  }

  return 'Please create a publication-ready flowchart, framework diagram, or system schematic draft on the editable canvas using the current data and citations. Keep the structure clear, labels accurate, and the result editable.'
}

export function isExplicitImageRequest(message: string): boolean {
  const normalized = message.toLowerCase()
  return IMAGE_REQUEST_KEYWORDS.some((keyword) => normalized.includes(keyword.toLowerCase()))
}

export function isExplicitImageEditRequest(message: string): boolean {
  const normalized = message.toLowerCase()
  return IMAGE_EDIT_REQUEST_KEYWORDS.some((keyword) => normalized.includes(keyword.toLowerCase()))
}

export function isExplicitImageGenerationRequest(message: string): boolean {
  const normalized = message.toLowerCase()
  return IMAGE_GENERATION_REQUEST_KEYWORDS.some((keyword) => normalized.includes(keyword.toLowerCase()))
}

export function isFigureLikePrompt(message: string): boolean {
  const normalized = message.toLowerCase()
  return FIGURE_REQUEST_KEYWORDS.some((keyword) => normalized.includes(keyword.toLowerCase()))
}

export function isExplicitStructuredCanvasRequest(message: string): boolean {
  const normalized = message.toLowerCase()
  return STRUCTURED_REQUEST_KEYWORDS.some((keyword) => normalized.includes(keyword.toLowerCase()))
}

export function shouldUseDatahubImageMode(params: {
  imageModeEnabled: boolean
  itemType?: DatahubItem['type'] | null
  userMessage: string
  hasManualImages: boolean
}): boolean {
  const { imageModeEnabled, itemType, userMessage, hasManualImages } = params
  if (!imageModeEnabled) return false
  if (hasManualImages) return true

  if (itemType === 'figure') {
    return !isExplicitStructuredCanvasRequest(userMessage)
  }

  if (itemType === 'chart' || itemType === 'table') {
    return isFigureLikePrompt(userMessage) || isExplicitImageRequest(userMessage)
  }

  return isFigureLikePrompt(userMessage) || isExplicitImageRequest(userMessage)
}

export function resolveDatahubCurrentImagePath(
  item?: Pick<DatahubItem, 'userReplacedImagePath' | 'renderedImagePath'> | null
) {
  return String(item?.userReplacedImagePath || item?.renderedImagePath || '').trim()
}

export function toRenderableFileUrl(path?: string, version?: string) {
  const value = String(path || '').trim()
  if (!value) return ''

  const appendVersion = (url: string) => {
    if (!version) return url
    return `${url}${url.includes('?') ? '&' : '?'}t=${encodeURIComponent(version)}`
  }

  if (/^(data:|https?:\/\/|file:\/\/\/)/i.test(value)) {
    return appendVersion(value)
  }

  const normalized = value.replace(/\\/g, '/')
  if (/^[A-Za-z]:\//.test(normalized)) {
    return appendVersion(encodeURI(`file:///${normalized}`))
  }
  if (normalized.startsWith('/')) {
    return appendVersion(encodeURI(`file://${normalized}`))
  }
  return appendVersion(encodeURI(`file:///${normalized}`))
}

function resolveLocalImagePath(pathOrUrl: string): string {
  const value = String(pathOrUrl || '').trim()
  if (!value) return ''
  if (!/^file:\/\//i.test(value)) return value

  const url = new URL(value)
  const decodedPath = decodeURIComponent(url.pathname || '')
  if (/^\/[A-Za-z]:\//.test(decodedPath)) {
    return decodedPath.slice(1)
  }
  return decodedPath || value
}

function inferImageMimeType(pathOrUrl: string): string {
  const normalized = String(pathOrUrl || '').toLowerCase()
  if (normalized.endsWith('.jpg') || normalized.endsWith('.jpeg')) return 'image/jpeg'
  if (normalized.endsWith('.webp')) return 'image/webp'
  if (normalized.endsWith('.gif')) return 'image/gif'
  if (normalized.endsWith('.bmp')) return 'image/bmp'
  if (normalized.endsWith('.svg')) return 'image/svg+xml'
  return 'image/png'
}

export async function filePathToDataUrl(path?: string, version?: string): Promise<string> {
  const value = String(path || '').trim()
  if (!value) return ''

  if (/^data:/i.test(value)) {
    return value
  }

  if (/^https?:\/\//i.test(value)) {
    const response = await fetch(toRenderableFileUrl(value, version))
    if (!response.ok) {
      throw new Error(`Failed to load reference image: ${response.status}`)
    }

    const blob = await response.blob()
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(reader.error || new Error('Failed to read reference image'))
      reader.readAsDataURL(blob)
    })
  }

  const filePath = resolveLocalImagePath(value)
  const base64 = await window.api.fs.read(filePath, 'base64')
  return `data:${inferImageMimeType(value)};base64,${base64}`
}

export function buildDatahubImageSystemPrompt(extraContext = '') {
  return [IMAGE_PROMPT_PREFIX, extraContext.trim()].filter(Boolean).join('\n\n')
}

export function normalizeDatahubImageModeSettings(
  settings?: Partial<DatahubImageModeSettings>
): DatahubImageModeSettings {
  return {
    style: { ...DEFAULT_DATAHUB_IMAGE_MODE_SETTINGS.style, ...settings?.style },
    tone: { ...DEFAULT_DATAHUB_IMAGE_MODE_SETTINGS.tone, ...settings?.tone },
    complexity: { ...DEFAULT_DATAHUB_IMAGE_MODE_SETTINGS.complexity, ...settings?.complexity },
    illustrationRichness: {
      ...DEFAULT_DATAHUB_IMAGE_MODE_SETTINGS.illustrationRichness,
      ...settings?.illustrationRichness
    }
  }
}

export function resolveDatahubImageModeSettingText(
  key: keyof DatahubImageModeSettings,
  settings?: Partial<DatahubImageModeSettings>
) {
  const normalized = normalizeDatahubImageModeSettings(settings)
  const setting = normalized[key]
  const custom = setting.custom.trim()
  if (setting.preset === 'custom') return custom || IMAGE_SETTING_PRESET_LABELS[DATAHUB_IMAGE_MODE_AUTO_VALUE]
  return (
    IMAGE_SETTING_PRESET_LABELS[setting.preset] || custom || IMAGE_SETTING_PRESET_LABELS[DATAHUB_IMAGE_MODE_AUTO_VALUE]
  )
}

export function buildDatahubImageSettingsPrompt(settings?: Partial<DatahubImageModeSettings>): string {
  const normalized = normalizeDatahubImageModeSettings(settings)
  const lines = (Object.keys(IMAGE_SETTING_LABELS) as Array<keyof DatahubImageModeSettings>).map((key) => {
    const value = resolveDatahubImageModeSettingText(key, normalized)
    return `- ${IMAGE_SETTING_LABELS[key]}：${value}`
  })

  return [
    '当前 AI 生图设置如下，请在 promptPlan 和最终 prompt 中自然落实；若用户本轮明确覆盖，以本轮用户要求优先：',
    ...lines,
    '- 当前 DataHub AI 生图模式只支持单张最终图生成/改图；不要规划多抽图、多候选图批量生成或多张参考图合成。',
    '- 支持两种输出形态：「直接 AI 生图」（整张栅格图片，消耗生图额度）与「生成可编辑图」（混合产物：结构/文字/箭头用 datahub_canvas_* 图元绘制，细胞/设备/人物等必要插画用 datahub_image_generate saveMode:"draft" 逐张生成后经 image 操作 sourceImagePath 插入，仅插画消耗生图额度）；用户未指明时在生图前的确认问题中一并询问，选可编辑图需列出预计插画张数。流程：canvas_status → 按清单 draft 生成插画 → canvas_draw 分批绘制（含 image 插入）→ canvas_audit + canvas_snapshot 自检（audit 的 hard 发现先修正）→ datahub_update_item({itemId, editorType:"drawio", diagramXmlPath}) 渲染预览。',
    '- AI 生图模式不是多阶段制图工作流：不要照搬 S0-S7、8 张草图、6 张候选图或 S7 图文终审链路；必须在当前 OpenCode 轮次内完整规划清楚，再一次性调用生图/改图工具，生成后一次性给出审计说明。',
    '- 生图/改图工具会读取设置页的“默认生图模型”：EasyIdea 托管生图模型按次计费（每次生图/改图从通用额度扣除 5 元），自定义 image-generation 模型使用其服务商额度。',
    '- 当前上下文出现这些设置时，视为用户已经打开“AI 生图”开关；新建或重做非数值论文图（示意图、框架图、结构图、流程图、架构图、机制图）默认必须调用 easyidea-domain_datahub_image_generate，改已有图默认调用 easyidea-domain_datahub_image_edit。',
    '- 直接修改当前条目时，datahub_image_generate / datahub_image_edit 默认使用 saveMode="replace_item"，让 DataHub 左侧预览显示最终 PNG。',
    '- 即使当前 DataHub 条目类型是 chart，或底层资源是空白 draw.io，也不要仅用 datahub_update_item / datahub_render_svg_png 生成结构化 draw.io/SVG 后结束；除非用户明确要求可编辑、draw.io、SVG、Plotly、精确统计图或表格。',
    '- 如果你判断本轮应该走结构化图而不是生图，必须先向用户说明原因并请求确认；不要在 AI 生图模式下自行切回结构化路线。用户在确认问题中主动选择「生成可编辑图」不属于降级，直接走 datahub_canvas_* 绘制路径即可。',
    '- 除真正调用默认生图模型外，其它涉及 AI 判断、图型诊断、promptPlan、finalFigureBrief、image_contract、质量审计和最终 prompt 编译的工作都必须由当前 OpenCode 会话完成。',
    '- MCP 工具不得嵌套调用文本 AI、视觉 AI 或 prompt 优化 AI；MCP 只执行读取、写入、渲染、额度查询和确定的生图/改图请求。',
    '- promptPlan 需要显式写入图型诊断：paper_slot、reader_question、figure_thesis、primary_subtype、secondary_labels、layout_skeleton、exact_labels、style_family、color_semantics、density、image_contract、negative_constraints。',
    '- image_contract 至少包含：必画节点、必画关系、禁止关系、箭头方向规则、主流程面积权重、detail panel 预算、图内标签策略、caption/legend 承担内容、禁止视觉元素；这些约束只由 OpenCode 编译和审计，MCP 不得生成或修正。',
    '- finalFigureBrief 必须说明图文分工：图内只放短标签、关键对象和关键关系；背景解释、符号说明、边界条件、证据来源和较长推理交给 caption / legend / description。',
    '- 箭头只能表示真实的信息流、样本流、控制流、推理流、更新关系或流程方向；不确定关系改为分组、callout 或 caption 承接，反向箭头、无依据箭头、重复装饰箭头属于语义错误。',
    '- 主流程必须是最大视觉区域和第一阅读路径；需要展开核心子模块时使用 detail panel / inset，但 detail panel 不能压过整体框架，单个 detail panel 默认不超过约 20-25% 视觉权重。',
    '- 生图/改图成功后必须给用户一段简短的检查小结（用用户的语言、白话写）：结论只能是“通过 / 有小问题 / 有明显问题 / 无法完成”之一，并写明主要问题和建议的下一步；若当前会话看不到图片预览，必须直接说明“没有看到图片，未做视觉检查”，不能声称已完成视觉审查。小结里不要出现内部字段名或英文状态码（如 imageAudit、visible_preview_checked、PASS、FLAG_MINOR）。',
    '- 若需要再次重生、改图或 audit-driven repair，必须先说明会再次消耗额度并获得用户明确授权；除非用户明确授权，否则不要自动二次调用 datahub_image_generate / datahub_image_edit。',
    '- “图例/小配图丰富度”指机制图里用于表达对象和场景的精美视觉元素，例如细胞、传感器、设备、坝体、声波、材料结构、实验装置等；必须服务科学表达，不要堆装饰。',
    '- 对网络结构图、长流程图和多模块机制图，必须保持元素自然比例；如果信息过密，优先采用分层、多行或适度简化布局，不要横向压缩图标、圆形、柱状图、频谱图或文字。',
    '- 当设置仍为“AI 自行决定”时，根据用户研究主题、期刊语境和图表用途做克制判断。'
  ].join('\n')
}

export function buildDatahubImageAssistantContextPrompt(options: {
  currentFileName?: string | null
  currentFilePath?: string | null
  moduleLabel?: string
  projectName?: string | null
  settings?: Partial<DatahubImageModeSettings>
  surfaceLabel: string
}): string {
  const currentFilePath = options.currentFilePath?.trim() || ''
  const currentFileIsDocx = /\.docx$/i.test(currentFilePath)
  const contextLines = [
    options.projectName?.trim() ? `- 当前项目：${options.projectName.trim()}` : '',
    options.moduleLabel?.trim() ? `- 当前模块：${options.moduleLabel.trim()}` : '',
    options.currentFileName?.trim() ? `- 当前文件：${options.currentFileName.trim()}` : '',
    currentFilePath ? `- 当前文件路径：${currentFilePath}` : ''
  ].filter(Boolean)

  return [
    '## AI 生图开关',
    `- 当前 ${options.surfaceLabel} 已开启“AI 生图”开关。`,
    '- 这表示本轮允许使用 EasyIdea 生图 MCP 工具和相关 Skills 完成图片生成、改图、科研插图润色或高清重绘；不要误判为只能做结构化 Plotly/draw.io。',
    '- 生出的图片由你根据任务自由处理：可以插入 LaTeX/Markdown，显示在聊天回复中，写入报告或作为后续工作素材。',
    '- 鼓励同时创建或更新 DataHub 图表条目保存最终图片，方便后续写作、报告和引用链路复用；如果图片被插入写作或报告，应尽量同步 datahub_upsert_citation 回写引用关系。',
    '- 写作场景中，如果用户要求插图进入 TeX，先定位目标 .tex 和图片保存位置，再用 file_replace/file_append 写入 \\includegraphics，必要时调用 writing_compile_latex 验证。',
    currentFileIsDocx
      ? '- 当前写作文件是 live DOCX：如果用户要求新增插图，生图成功后必须调用 easyidea-domain_writing_docx_insert_image 写回当前 Word 文档；如果上下文里有 Live targetId，必须把 targetId 一起传给插图工具以恢复历史选区位置，但不要把 targetId 填到 runtimeSelectionId/selectionAnchorId，后两者只接受 rsel-* 锚点。若没有锚点，先调用 easyidea-domain_writing_docx_get_structure 读取章节/图题/表题/候选位置，再用 easyidea-domain_writing_docx_resolve_insert_position 或把 figureLabel/title/caption/nearText/section/query 传给 insert_image 自动定位；insert_image 也会从 DataHub 生图记录中抽取图号/图题线索。只有结构读取和确定性定位都失败才问用户选择位置，不要退回当前光标。插图成功后不要仅为图注调用 writing_docx_save_revision，除非用户明确要求改写选中文字。如果用户从 DOCX 图片右键「加入聊天」后要求扩充、重绘、替换或优化图片，生图/改图成功后必须调用 easyidea-domain_writing_docx_replace_image，把 imagePath/dataUrl 写回当前 Word 图片位置；不要只返回图片路径，也不要读取或覆盖 .docx 二进制文件。'
      : '',
    '- 若当前没有绑定项目、没有目标文件，或生成图片会消耗额度且核心内容/风格/写回方式仍不清楚，先问 1 个关键问题再调用生图/改图工具。',
    contextLines.length > 0 ? ['## 当前上下文', ...contextLines].join('\n') : '',
    '## AI 生图设置',
    buildDatahubImageSettingsPrompt(options.settings)
  ]
    .filter(Boolean)
    .join('\n\n')
}

export function buildNextFigureName(existingNames: Iterable<string>): string {
  const normalized = new Set(
    Array.from(existingNames, (name) =>
      String(name || '')
        .trim()
        .toLowerCase()
    )
  )
  let index = 1
  while (normalized.has(`ai figure ${index}`.toLowerCase())) {
    index += 1
  }
  return `AI Figure ${index}`
}
