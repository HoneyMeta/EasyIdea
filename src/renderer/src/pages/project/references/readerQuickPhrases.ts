import type { ModuleQuickPhrase } from '@renderer/pages/project/shared/ModuleChatPanel'

/** Quick phrases of the PDF reader's AI panel; the chat panel shows `labelKey` in the UI language. */
export const READER_QUICK_PHRASES: ModuleQuickPhrase[] = [
  {
    label: '总结核心贡献',
    labelKey: 'moduleChat.quickPhrase.reader.summarizeContributions',
    prompt: '请基于当前文献，概括它解决的问题、核心贡献、最重要的实验结论，以及最值得记住的一点。'
  },
  {
    label: '讲清方法路线',
    labelKey: 'moduleChat.quickPhrase.reader.explainMethod',
    prompt: '请把当前文献的方法路线按步骤讲清楚，重点解释输入输出、关键模块、训练/推理流程和设计动机。'
  },
  {
    label: '提炼实验结论',
    labelKey: 'moduleChat.quickPhrase.reader.experimentFindings',
    prompt: '请总结当前文献的实验设置、主要对比对象、核心结果、消融发现，以及哪些结论最可靠。'
  },
  {
    label: '指出局限与启发',
    labelKey: 'moduleChat.quickPhrase.reader.limitations',
    prompt: '请分析当前文献的局限、潜在假设、可能失效场景，以及对后续研究最有价值的启发。'
  },
  {
    label: '生成汇报提纲',
    labelKey: 'moduleChat.quickPhrase.reader.talkOutline',
    prompt: '请围绕当前文献生成一份适合组会汇报的提纲，结构包含研究背景、问题定义、方法、实验、结论、局限和启发。'
  }
]
