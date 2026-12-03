/**
 * 本周进展：从项目存档历史、课题状态、待办和实验记录收集事实（确定性），文字由模型写。
 */
import { loggerService } from '@logger'
import type { Project } from '@renderer/types/easyidea'

import { listExperimentRuns } from './ExperimentRunLogService'
import {
  buildWeeklyDigestData,
  buildWeeklyDigestFileName,
  type DigestCommitInput,
  type DigestRange,
  renderWeeklyDigestFacts,
  type WeeklyDigestProjectData
} from './weeklyDigestCore'

const logger = loggerService.withContext('WeeklyDigestService')

const GIT_LOG_DEPTH = 300
const MAX_COMMITS_WITH_FILES = 40

export const WEEKLY_DIGEST_RELATIVE_DIR = 'reports/weekly'

async function collectCommits(project: Project, range: DigestRange): Promise<DigestCommitInput[]> {
  if (!project.dataPath) return []
  try {
    const repoInfo = await window.api.git.getRepoInfo(project.dataPath).catch(() => null)
    if (repoInfo && repoInfo.isRepo === false) return []
    const repo = repoInfo?.rootPath || project.dataPath
    const entries = ((await window.api.git.log(repo, GIT_LOG_DEPTH).catch(() => [])) || []) as Array<{
      oid: string
      message: string
      author?: string
      timestamp: number
    }>
    const inRange = entries.filter((entry) => {
      const time = Number(entry.timestamp) * 1000
      return time >= range.since.getTime() && time <= range.until.getTime()
    })
    const commits: DigestCommitInput[] = []
    for (const [index, entry] of inRange.entries()) {
      let files: string[] | undefined
      if (index < MAX_COMMITS_WITH_FILES) {
        const diff = ((await window.api.git
          .diffRange(repo, `${entry.oid}^`, entry.oid)
          .catch(() => window.api.git.diffRange(repo, '', entry.oid))
          .catch(() => [])) || []) as Array<{ path: string }>
        files = diff.map((file) => file.path)
      }
      commits.push({
        oid: entry.oid,
        message: String(entry.message || ''),
        timestamp: Number(entry.timestamp),
        author: entry.author,
        files
      })
    }
    return commits
  } catch (error) {
    logger.warn('Failed to read archive history for weekly digest', error as Error)
    return []
  }
}

export async function collectWeeklyDigestForProject(params: {
  project: Project
  range: DigestRange
  statusLabel: (statusId: string) => string
}): Promise<WeeklyDigestProjectData> {
  const [commits, runs] = await Promise.all([
    collectCommits(params.project, params.range),
    params.project.dataPath ? listExperimentRuns(params.project.dataPath).catch(() => []) : Promise.resolve([])
  ])
  return buildWeeklyDigestData({
    project: params.project,
    range: params.range,
    statusLabel: params.statusLabel,
    commits,
    runs
  })
}

export function buildWeeklyDigestToolPayload(range: DigestRange, projects: WeeklyDigestProjectData[]) {
  return {
    success: true,
    range: { since: range.sinceDate, until: range.untilDate },
    projectCount: projects.length,
    projects,
    factsMarkdown: renderWeeklyDigestFacts(projects),
    writingGuide: [
      '用中文写“本周进展”Markdown，每个课题一节，依次为：本周完成、关键结果、问题与阻碍、下周计划。',
      '只能使用 projects / factsMarkdown 里的内容：完成事项来自存档提交、完成的待办和状态变化；关键结果只写实验记录里的指标原值，并注明 run 编号与提交号；没有记录就写“本周没有记录到实验结果”，不得补充或估算数字。',
      '问题与阻碍只写有依据的：失败的运行（退出码非 0）、逾期待办、状态备注里写明的问题；没有就写“未记录到”。',
      '下周计划优先列未完成待办（含截止日期）；需要推测时明确标注“建议”。',
      '提交信息照实概括，不要把一次提交夸大成多项成果；文字平实具体。',
      '写完后把完整 Markdown 发给用户；用户要保存时调用 project_weekly_digest_save。'
    ],
    saveTool: 'project_weekly_digest_save'
  }
}

function joinPath(base: string, relative: string): string {
  return `${String(base || '').replace(/[\\/]+$/, '')}/${relative}`
}

/** 保存到 <项目>/reports/weekly/<日期>-本周进展.md，同名时加序号，不覆盖 */
export async function saveWeeklyDigestMarkdown(params: {
  project: Project
  markdown: string
  untilDate: string
  title?: string
}): Promise<{ filePath: string; relativePath: string }> {
  const markdown = String(params.markdown || '').trim()
  if (!markdown) {
    throw new Error('markdown 不能为空')
  }
  if (!params.project.dataPath) {
    throw new Error('项目没有本地目录，无法保存')
  }
  const dir = joinPath(params.project.dataPath, WEEKLY_DIGEST_RELATIVE_DIR)
  await window.api.file.mkdir(dir)
  const baseName = buildWeeklyDigestFileName(params.untilDate, params.title)
  let fileName = baseName
  for (let index = 2; index < 100; index += 1) {
    if (!(await window.api.file.exists(joinPath(dir, fileName)).catch(() => false))) break
    fileName = baseName.replace(/\.md$/, `-${index}.md`)
  }
  const filePath = joinPath(dir, fileName)
  await window.api.file.write(filePath, `${markdown}\n`)
  return { filePath, relativePath: `${WEEKLY_DIGEST_RELATIVE_DIR}/${fileName}` }
}
