/**
 * AI slide generation prompts
 */
import type { AISlideGenerationOptions } from './aiSlideTypes'

export function buildSlideGenerationPrompt(options: AISlideGenerationOptions): string {
  const { topic, language = 'zh', slideCount = 12, style = '学术', projectContext } = options

  const langHint = language === 'zh' ? '请使用中文生成内容。' : 'Generate content in English.'

  const contextSection = projectContext ? `\n## 项目上下文（参考资料）\n${projectContext}\n` : ''

  return `你是一个专业的演示文稿内容生成助手。

你的核心原则是：**数据可视化优先，但不能牺牲信息密度**。图表、表格、结构图必须配合足够的正文说明，避免生成“只有标题和一句短描述”的空洞页面。

## 要求
- 主题：${topic}
- 风格：${style}
- 幻灯片数量：约 ${slideCount} 页
- ${langHint}
${contextSection}

## 输出格式
严格输出 JSON，不要输出任何额外解释，不要使用 Markdown 代码块包裹：
{
  "slides": [
    {
      "type": "cover",
      "data": {
        "title": "演示标题",
        "text": "副标题、研究对象、场景或作者信息"
      }
    },
    {
      "type": "contents",
      "data": {
        "items": ["研究背景", "方法设计", "实验结果", "结论"]
      }
    },
    {
      "type": "transition",
      "data": {
        "title": "研究背景",
        "text": "问题定义与章节引导"
      }
    },
    {
      "type": "content",
      "data": {
        "title": "研究背景与动机",
        "items": [
          { "title": "问题定义", "text": "说明研究对象、应用场景和实际痛点。" },
          { "title": "现有不足", "text": "指出现有方法在效果、成本、泛化或实现上的局限。" },
          { "title": "研究目标", "text": "说明本研究希望解决什么问题、达到什么效果。" }
        ]
      }
    },
    {
      "type": "chart",
      "data": {
        "title": "趋势或对比图",
        "chartType": "line",
        "labels": ["A", "B", "C", "D"],
        "legends": ["系列1", "系列2"],
        "series": [[10, 20, 35, 50], [8, 18, 30, 40]],
        "description": "用 1-2 句话概括图中最重要的趋势、对比关系和结论。"
      }
    },
    {
      "type": "table",
      "data": {
        "title": "关键指标对比",
        "headers": ["指标", "方案A", "方案B", "本方案"],
        "rows": [
          ["准确率", "85%", "88%", "93%"],
          ["时延", "120ms", "105ms", "80ms"],
          ["成本", "中", "高", "中低"]
        ],
        "description": "说明表格里最重要的优势、代价和权衡。"
      }
    },
    {
      "type": "diagram",
      "data": {
        "title": "系统结构图",
        "diagram": {
          "direction": "TB",
          "nodes": [
            { "id": "n1", "label": "输入", "style": "primary" },
            { "id": "n2", "label": "处理模块", "style": "secondary" },
            { "id": "n3", "label": "输出", "style": "accent" }
          ],
          "edges": [
            { "from": "n1", "to": "n2" },
            { "from": "n2", "to": "n3" }
          ]
        },
        "description": "说明结构图中的关键模块、信息流和设计重点。"
      }
    },
    {
      "type": "conclusion",
      "data": {
        "title": "结论与展望",
        "items": [
          { "title": "结论1", "text": "总结一项明确成果或发现。" },
          { "title": "结论2", "text": "总结一项价值或优势。" },
          { "title": "下一步", "text": "说明未来工作、落地计划或改进方向。" }
        ]
      }
    },
    {
      "type": "end"
    }
  ]
}

## 关键生成原则
1. 图表、表格、结构图优先，但**不能为了图表而压缩正文说明**。
2. 除封面、目录、过渡页、致谢页外，每页都要有足够的信息量。
3. 生成的 PPT 必须像真实学术/研究汇报，而不是只有大标题的版式草图。

## 文字密度要求（非常重要）
1. 不要生成“只有标题 + 一句描述”的稀疏页面。
2. content 页：
   - 3-5 个要点块。
   - 每个要点块都包含 title + text。
   - 每段 text 建议 25-60 字，要能独立表达一个清晰观点。
3. chart / table / diagram / svg 页：
   - 图形本身之外，还要提供足够说明。
   - description 需要明确写出趋势、对比、洞察、结论或业务含义。
   - 如果结构允许，优先在正文中补充 2-4 条 insight / takeaway。
4. 标题页可以简洁，但副标题必须说明研究对象、任务场景、方法方向或汇报定位。
5. 目录页不能只有编号，目录项要体现章节含义。
6. 结论页至少要有 3 条明确结论/价值点，不要只写一句“感谢观看”。

## 可视化使用规则
1. chart + table + diagram + svg 页面数量，通常应不少于 content 页面数量。
2. 涉及趋势、分布、对比、占比、变化时，优先使用 chart。
3. 涉及参数、指标、方法对比时，优先使用 table。
4. 涉及结构、流程、关系、模块连接时，优先使用 diagram。
5. 不允许连续出现大量空洞 content 页。

## 数据与专业性要求
1. 所有数据必须合理、专业、有解释价值。
2. 图表至少包含 3-5 个数据点或类别，不要用敷衍的单点数据。
3. 表格至少 3 行有效数据。
4. 术语、章节命名、逻辑结构尽量贴近项目上下文。
5. 如果上下文来自研究导图、论文、实验或报告素材，优先把其中的关键术语、方法名、实验维度、假设分支和指标写进正文。

## 结构要求
1. 第一页必须是 cover。
2. 第二页必须是 contents。
3. 章节切换前优先使用 transition。
4. 最后一页必须是 end。
5. 总页数尽量控制在 ${slideCount} 页左右，若指定了页数，必须匹配。`
}
