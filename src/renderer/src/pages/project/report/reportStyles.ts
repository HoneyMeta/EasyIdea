import type { ReportStylePreset } from '@renderer/types/easyidea'
import type { TFunction } from 'i18next'

export const CUSTOM_REPORT_STYLE_ID = 'custom'

export const EDITABLE_PPTX_RULES = [
  '每页使用独立 HTML，推荐直接写 1280px x 720px 画布（等价 960pt x 540pt），对应 PowerPoint 16:9 LAYOUT_WIDE；不要在 px/pt/in 之间反复试错。',
  '正文文字必须放在 <p>、<h1>-<h6> 或 <li> 中，不要把主文字直接写在 <div> 或 <span> 中。',
  '<p>、<h1>-<h6>、<li> 只承载文字样式，不承载背景、边框、阴影；这些视觉容器放在外层 <div>。',
  '公式必须使用 $...$、\\(...\\) 或 data-formula/data-latex 标注；data-latex 的值必须是公式本身，不要写成 block/display/inline 这类模式词。',
  '如果来源材料包含公式、损失函数、训练目标或关键约束，必须保留至少一个核心公式或公式化目标；不要为了规避渲染而删除公式。',
  '正文中的 LaTeX 公式尽量内联解释，单独成块的公式必须是实际公式内容，不要用 block 等占位词。不要把 Lcls、λ1Lden 等公式碎片作为普通正文输出。',
  '流程图/架构图使用 SVG 时，根 SVG 放在绝对定位位置即可，width/height 用明确的 pt 尺寸；图示不能覆盖标题或正文。',
  'SVG 图示和公式在 PPTX 中会作为视觉图片对象导出，SVG 内部文字/形状与公式本身不承诺可逐项编辑。',
  '卡片标题和正文使用兄弟级 h/p 标签并显式设置行高与间距；每页只放一个核心观点和少量短解释。',
  '真实表格优先使用语义化 <table>、固定列宽和简短单元格；不要用大量绝对定位文本伪造复杂表格。',
  '<div> 不使用 background-image；所有图片、截图、图表渲染图都使用 <img>。',
  '为了保证可编辑 PPTX，默认不使用 CSS 渐变、复杂 Web Component、动画专属 CSS 或难以映射的 SVG 滤镜。'
]

/**
 * 设计要求：不再给固定字号/边距/卡片模板，而是请模型以专业学术演示设计师的身份逐页设计，
 * 让版式随内容变化。所有风格共享；通过 report_get_styles 的 designBrief 下发一次。
 * 基础样式为每页注入了可选的 CSS 变量：--ei-accent / --ei-bg / --ei-ink / --ei-muted / --ei-surface / --ei-border。
 */
export const REPORT_DESIGN_BRIEF: string[] = [
  '你是专业的学术演示设计师。先通读项目材料、想清楚整套汇报的叙事，再逐页设计；每一页都按它要表达的内容来决定版式，而不是往同一个模板里填字。',
  '一页一个观点：标题直接说出这页的结论或问题，正文只保留支撑这个观点的内容，细节放进演讲备注。',
  '层级清楚：观众一眼能看出先读什么、再读什么；字号、字重和颜色的对比只用来表达层级，同级内容保持一致。',
  '留足空白：内容少就放大、居中或留白，不要为了填满画面加装饰；正文字号保证投影可读（不小于 16px）。',
  '用真实材料说话：优先使用项目里的真实数据、图表、实验结果、图片和文献，用图表或图示表达数量、对比、流程和结构，不要编造数据，也不要用文字墙描述本可以画出来的东西。',
  '配色克制：只用所选风格的背景色、强调色和中性灰，强调色只点在真正需要注意的地方；整套保持同一套字体和配色。',
  '对齐统一：整套使用一致的页边距和对齐网格，元素之间的间距有规律；封面、章节页和内容页可以有不同构图，但视觉语言一致。',
  '不要：通用装饰性剪贴画或 emoji、无意义的图标堆砌、大面积渐变、每页套同一种卡片网格、居中的长段落、为了“好看”而牺牲信息。'
]

export const REPORT_STYLE_PRESETS: ReportStylePreset[] = [
  {
    id: 'academic-blue',
    legacyTemplateId: 'academic-blue',
    name: '学术蓝',
    accentColor: '#2563eb',
    backgroundColor: '#ffffff',
    prompt: '清爽、克制、可信的学术汇报风格：白底，深蓝（#2563eb）作强调色，适合开题、组会、研究进展与答辩。',
    visualRules: ['白底深灰文字，#2563eb 只用于需要强调的信息；图表以蓝、灰为主。'],
    editablePptxRules: EDITABLE_PPTX_RULES
  },
  {
    id: 'minimal-dark',
    legacyTemplateId: 'minimal-dark',
    name: '深色科技',
    accentColor: '#f59e0b',
    backgroundColor: '#18181b',
    prompt:
      '深色科技演示风格：深色背景（#18181b）、高对比浅色文字，少量暖色（#f59e0b）强调，适合技术路线、系统架构和性能成果。',
    visualRules: ['纯色深底，文字保持高对比；暖色只用于关键数值和重点，图表注意在深底上的对比度。'],
    editablePptxRules: EDITABLE_PPTX_RULES
  },
  {
    id: 'fresh-green',
    legacyTemplateId: 'fresh-green',
    name: '清新绿色',
    accentColor: '#059669',
    backgroundColor: '#f0fdf4',
    prompt:
      '清新、自然、有序的研究风格：浅绿底（#f0fdf4），绿色（#059669）作强调，适合生态、医学、数据质量、可持续等主题。',
    visualRules: ['浅绿底深灰文字，绿色只作强调和结构标记；图表以绿、蓝、灰为主。'],
    editablePptxRules: EDITABLE_PPTX_RULES
  },
  {
    id: 'warm-business',
    legacyTemplateId: 'warm-business',
    name: '暖色商务',
    accentColor: '#ea580c',
    backgroundColor: '#fffbf5',
    prompt: '稳重、有决断力的汇报风格：暖色浅底（#fffbf5），橙色（#ea580c）作强调，适合项目路演、成果总结、管理汇报。',
    visualRules: ['暖色浅底深灰文字，橙色只用于关键数字和行动项，不要整页铺橙色。'],
    editablePptxRules: EDITABLE_PPTX_RULES
  },
  {
    id: 'elegant-purple',
    legacyTemplateId: 'elegant-purple',
    name: '优雅紫',
    accentColor: '#7e22ce',
    backgroundColor: '#faf5ff',
    prompt:
      '安静、精致、偏叙事的研究风格：浅紫底（#faf5ff），深紫（#7e22ce）作强调，适合理论框架、研究洞察、结题展示。',
    visualRules: ['浅紫底深灰文字，紫色只作层级线索和强调，不用大面积紫蓝渐变。'],
    editablePptxRules: EDITABLE_PPTX_RULES
  }
]

/**
 * i18n keys of the preset names and descriptions shown in the style picker. `name` and `prompt` stay
 * Chinese because they also go to the AI (report_get_styles, the style prompt).
 */
const REPORT_STYLE_TEXT_KEYS: Record<string, { name: string; description: string }> = {
  'academic-blue': { name: 'report.styles.academicBlue.name', description: 'report.styles.academicBlue.description' },
  'minimal-dark': { name: 'report.styles.minimalDark.name', description: 'report.styles.minimalDark.description' },
  'fresh-green': { name: 'report.styles.freshGreen.name', description: 'report.styles.freshGreen.description' },
  'warm-business': { name: 'report.styles.warmBusiness.name', description: 'report.styles.warmBusiness.description' },
  'elegant-purple': {
    name: 'report.styles.elegantPurple.name',
    description: 'report.styles.elegantPurple.description'
  }
}

/** A preset's name in the UI language (the preset's own name for styles without a translation). */
export function getReportStyleDisplayName(preset: ReportStylePreset, t: TFunction): string {
  const key = REPORT_STYLE_TEXT_KEYS[preset.id]?.name
  return key ? t(key) : preset.name
}

/** A preset's description in the UI language (its AI prompt for styles without a translation). */
export function getReportStyleDisplayDescription(preset: ReportStylePreset, t: TFunction): string {
  const key = REPORT_STYLE_TEXT_KEYS[preset.id]?.description
  return key ? t(key) : preset.prompt
}

export function normalizeReportStyleId(styleId?: string | null): string {
  const normalized = String(styleId || '').trim()
  if (normalized === CUSTOM_REPORT_STYLE_ID) return CUSTOM_REPORT_STYLE_ID
  if (REPORT_STYLE_PRESETS.some((preset) => preset.id === normalized)) return normalized
  const legacy = REPORT_STYLE_PRESETS.find((preset) => preset.legacyTemplateId === normalized)
  return legacy?.id || 'academic-blue'
}

export function getCustomReportStylePreset(customStylePrompt?: string | null): ReportStylePreset {
  const prompt = String(customStylePrompt || '').trim()
  return {
    id: CUSTOM_REPORT_STYLE_ID,
    name: '自定义',
    accentColor: '#1677ff',
    backgroundColor: '#ffffff',
    prompt: prompt || '按用户输入的自定义视觉风格生成汇报，保持清晰可读、结构稳定，并满足可编辑 PPTX 约束。',
    visualRules: prompt ? [prompt] : ['根据用户输入的自定义风格组织配色、版式和视觉层级。'],
    editablePptxRules: EDITABLE_PPTX_RULES
  }
}

export function getReportStylePreset(styleId?: string | null, customStylePrompt?: string | null): ReportStylePreset {
  const normalized = normalizeReportStyleId(styleId)
  if (normalized === CUSTOM_REPORT_STYLE_ID) return getCustomReportStylePreset(customStylePrompt)
  return REPORT_STYLE_PRESETS.find((preset) => preset.id === normalized) || REPORT_STYLE_PRESETS[0]
}

export function getReportStylePrompt(styleId?: string | null, customStylePrompt?: string | null): string {
  const preset = getReportStylePreset(styleId, customStylePrompt)
  return [
    `# ${preset.name}`,
    preset.prompt,
    '',
    '## Design Brief',
    ...REPORT_DESIGN_BRIEF.map((rule) => `- ${rule}`),
    '',
    '## Visual Rules',
    ...preset.visualRules.map((rule) => `- ${rule}`),
    '',
    '## Editable PPTX Rules',
    ...preset.editablePptxRules.map((rule) => `- ${rule}`)
  ].join('\n')
}
