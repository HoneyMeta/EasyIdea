import {
  BUILTIN_WRITING_AI_REDUCE_SKILL_FILENAME,
  BUILTIN_WRITING_PLAGIARISM_REDUCE_SKILL_FILENAME
} from '@renderer/services/BuiltInSkillService'
import type { SelectedSkillReference } from '@renderer/types/plugin'

import type { EIPaperAnnotationKind, EIPaperReduceMode } from './eipaper'

export type WritingRewriteKind = Extract<EIPaperAnnotationKind, 'ai_rate' | 'plagiarism'>
export type WritingRewriteMode = EIPaperReduceMode

export const WRITING_AI_REDUCE_SKILL: SelectedSkillReference = {
  filename: BUILTIN_WRITING_AI_REDUCE_SKILL_FILENAME,
  name: '内置 Skill · 学术降AI率',
  description: '弱化 EIPaper 或 LaTeX 论文片段的 AI 写作痕迹。'
}

export const WRITING_PLAGIARISM_REDUCE_SKILL: SelectedSkillReference = {
  filename: BUILTIN_WRITING_PLAGIARISM_REDUCE_SKILL_FILENAME,
  name: '内置 Skill · 学术降重复率',
  description: '根据查重报告或选中文本执行学术降重。'
}

export function getWritingRewriteSkillReferences(kinds: WritingRewriteKind[]): SelectedSkillReference[] {
  const selected: SelectedSkillReference[] = []
  if (kinds.includes('ai_rate')) selected.push(WRITING_AI_REDUCE_SKILL)
  if (kinds.includes('plagiarism')) selected.push(WRITING_PLAGIARISM_REDUCE_SKILL)
  return selected
}

export function formatWritingRewriteKind(kind: WritingRewriteKind): string {
  return kind === 'ai_rate' ? '降AI率' : '降重复率'
}

export function writingRewriteModeToLabel(mode: WritingRewriteMode): string {
  if (mode === 'light') return '轻度'
  if (mode === 'deep') return '重度'
  return '中度'
}

export function writingRewriteModeToPromptValue(kind: WritingRewriteKind, mode: WritingRewriteMode): string {
  if (kind === 'ai_rate') {
    if (mode === 'light') return 'light'
    if (mode === 'deep') return 'deep'
    return 'academic'
  }
  return mode
}
