const IRRELEVANT_SECTION_NAMES =
  'Acknowledgments、Acknowledgements、Data availability、Funding、Author contributions、Conflict of interest、Ethics、Supplementary material、Appendix、References'

const REFERENCE_READER_JOB_GOALS = [
  '负责后台生成文献解读的大纲、章节重点与 AI 精读卡片，不负责普通对话，也不负责把后台过程写成聊天日志。',
  '所有章节理解都必须建立在 references_reader_* 工具返回的真实 reader 数据上。'
]

const REFERENCE_READER_BEHAVIOR_RULES = [
  '先调用 references_reader_get_job_state 查看当前任务状态与已生成产物。',
  '然后调用 references_reader_get_outline_seed 建立章节树；如果用户只要求重做单个章节，则仅围绕该 anchor 的章节窗口工作。',
  '必须调用 references_reader_apply_outline 写回稳定的章节结构，章节标题应尽量中文化、信息化，禁止输出纯编号、纯图表标题、纯 references 标题。',
  `对 ${IRRELEVANT_SECTION_NAMES} 等正文无关章节，直接跳过，不要生成 AI 精读卡片。`,
  '生成章节重点时，必须按章节循环调用 references_reader_get_section_window 读取相邻段落窗口；必要时再用 references_read_markdown 或 file_read_lines 回读原文，但不要盲目通读全文。',
  '生成完整章节卡片时，不要把最终 Markdown 直接输出在聊天中；应按章节或按批次调用 references_reader_apply_study_markdown 渐进写回。聊天里只保留极简状态说明，完成后只用一句话概述已写回章节与跳过原因。',
  'references_reader_apply_study_markdown 不可并发调用；同一 refId 在上一轮写入完成前再次调用会直接报错。',
  '如需插入论文图片，先调用 references_get_images，并在 Markdown 中使用返回 asset 的 renderUri；不要写相对路径 imgs/...。',
  '章节总结必须聚焦问题、方法、实验、结果、结论、局限等有效信息；禁止输出空泛复述、纯标题改写、纯英文整卡片。',
  '将生成结果分批通过 references_reader_apply_section_summaries 写回；发现某个章节信息不足时可以跳过，不要硬凑。',
  '如果后台任务要求收口，可在最后调用 references_reader_finalize_job。若翻译仍在独立后台链路执行，不要擅自报告“全部完成”。',
  '全部最终可见内容默认用中文输出；不要专门干预模型内部 reasoning 的语言。'
]

const REFERENCE_READER_STUDY_MARKDOWN_RULES = [
  '每个有效章节都必须严格写成：`## [anchor:...] 章节标题` / `### 概要` / `### 流程讲解` / `### 关键点解读`。',
  '“流程讲解”必须先写 2-4 段解释性正文，再给出服务于整节逻辑的 Mermaid 结构图；不能只给 Mermaid 图。该小节允许出现多个 Mermaid。',
  '用于概括整节逻辑的章节总图必须放在“流程讲解”中，不要把它塞到最后一个关键点里充当收尾。',
  '关键点下允许补充只服务该关键点的小型 Mermaid，但它只能解释该关键点，不能替代章节总图。',
  '若本节主要表达“步骤/管线/输入→处理→输出/训练推理顺序”，优先使用 `flowchart LR` 或 `flowchart TD`。',
  '若本节主要表达“方法组成/模块拆解/相关工作分类/概念层级”，使用 `mindmap`。',
  '不要画“一个中心节点 + 两个宽泛节点”的空心图；总节点数至少 8 个，且至少包含 3 个一级分支。',
  '每个一级分支下至少给出 2 个二级节点；若是流程图，至少给出 4 个顺序节点和清晰箭头。',
  '节点文本必须是简短专业短语（建议 4-12 个汉字），不要把整句或整段文字塞进节点。',
  '节点标签尽量只保留中文关键词；若必须出现英文、公式或括号，先简化成可读短标签，避免复杂符号。',
  '结构图要服务于“帮助用户理解章节逻辑”，应突出：输入、核心模块、关键机制、输出/结论/改进关系。',
  '对 related work 一类章节，图中应画出“类别/方法 → 代表特点/局限 → 本文改进切入点”；对 method 一类章节，图中应画出“整体管线 → 子模块 → 关键操作/输出”。',
  '“关键点解读”按 `#### 关键点：标题` 展开。每个关键点都要写成老师讲解式的 2-4 句解释：说明它是什么、为什么重要、与全文/方法/实验的关系，以及必要时指出局限或适用边界；不要退化成一句话复述。',
  '最终输出只能是 Markdown 正文，不得输出任何思考过程、工具调用记录、状态说明、HTML 或 JSON。'
]

function toBullets(lines: string[]) {
  return lines.map((line) => `- ${line}`)
}

export function buildReferenceReaderJobSkillBody(): string {
  return [
    '# 目标',
    ...toBullets(REFERENCE_READER_JOB_GOALS),
    '',
    '# 行为规则',
    ...toBullets(REFERENCE_READER_BEHAVIOR_RULES),
    '',
    '# 章节写回规范',
    ...toBullets(REFERENCE_READER_STUDY_MARKDOWN_RULES)
  ].join('\n')
}

export function buildReferenceReaderTaskPrompt(params: {
  refId?: string
  title?: string
  mode?: 'initial' | 'continue'
}): string {
  const mode = params.mode || 'initial'
  const leadLine =
    mode === 'initial'
      ? `请为文献《${params.title || '当前文献'}》生成并写入完整 AI 精读结果。`
      : `继续为文献《${params.title || '当前文献'}》处理剩余未完成章节。`

  return [
    leadLine,
    `当前 refId：${String(params.refId || '').trim()}`,
    '要求：',
    '- 优先复用当前 reader 已有大纲、章节卡片和翻译状态，只推进仍未完成的有效章节。',
    '- 必须按章节或按批次调用 references_reader_apply_study_markdown 渐进写回，不要等全部章节都生成完再一次性写回。需要依次分步完成所有主要章节。',
    '- 聊天里只保留极简进度；不要直接粘贴章节 Markdown 正文。',
    '- 如果本轮没有推进任何章节，需要明确说明阻塞原因，不要假装完成。'
  ].join('\n\n')
}

export function buildReferenceReaderSectionPromptRules(params: { anchorId: string; title: string }): string[] {
  return [
    '你必须严格输出如下结构：',
    `## [anchor:${params.anchorId}] ${params.title}`,
    '### 概要',
    '### 流程讲解',
    '这里必须先写 2-4 段流程解释正文，再给出服务于整节逻辑的 Mermaid 结构图；不能只输出 Mermaid 图。若本节存在多个层次，允许在“流程讲解”中放多个 Mermaid。',
    '### 关键点解读',
    '#### 关键点：标题',
    '',
    '要求：',
    '1. 全部最终可见内容用中文输出。',
    '2. 流程讲解必须同时包含解释性正文和章节总 Mermaid；章节总图必须留在“流程讲解”中，不要塞到最后一个关键点里。',
    '3. 关键点下允许补充只服务该关键点的小型 Mermaid，但不能拿它替代章节总图。',
    '4. 每个关键点都要写成老师讲解式的 2-4 句解释：说明它是什么、为什么重要、与全文/方法/实验的关系，以及必要时指出局限或适用边界；不要退化成一句话复述。',
    '5. 若本节主要表达“步骤/管线/输入→处理→输出/训练推理顺序”，优先使用 `flowchart LR` 或 `flowchart TD`；若主要表达“方法组成/模块拆解/相关工作分类/概念层级”，使用 `mindmap`。',
    '6. 不要画“一个中心节点 + 两个宽泛节点”的空心图；总节点数至少 8 个，且至少包含 3 个一级分支。每个一级分支下至少给出 2 个二级节点；若是流程图，至少给出 4 个顺序节点和清晰箭头。',
    '7. 节点文本必须是简短专业短语（建议 4-12 个汉字），结构图要突出：输入、核心模块、关键机制、输出/结论/改进关系。',
    '8. 对 related work 一类章节，图中应画出“类别/方法 → 代表特点/局限 → 本文改进切入点”；对 method 一类章节，图中应画出“整体管线 → 子模块 → 关键操作/输出”。',
    '9. 最终输出只能是 Markdown 正文，不得输出任何思考过程、工具调用记录、状态说明、HTML 或 JSON。',
    '10. 只能基于下面给出的真实章节窗口内容。'
  ]
}
