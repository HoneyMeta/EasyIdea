import { describe, expect, it } from 'vitest'

import { CN_THESIS_TEMPLATES } from '../../../../src/renderer/src/pages/project/writing/cnThesisTemplates'
import type { LatexProjectSource } from '../latexSource'
import {
  checkLatexFormat,
  checkPlainTextFormat,
  DEFAULT_THESIS_FORMAT_RULES,
  parseGeometryOptions,
  resolveFormatRules
} from '../thesisFormatCheck'

function project(main: string, extra: Record<string, string> = {}, bib = ''): LatexProjectSource {
  return {
    mainPath: 'main.tex',
    files: [
      { path: 'main.tex', content: main },
      ...Object.entries(extra).map(([path, content]) => ({ path, content }))
    ],
    bibFiles: [{ path: 'references.bib', content: bib }],
    missingFiles: []
  }
}

const rulesOf = (report: ReturnType<typeof checkLatexFormat>) => report.issues.map((issue) => issue.rule)

describe('thesis templates pass their own format check', () => {
  it('学位论文 template has no errors or warnings under the default profile', () => {
    const report = checkLatexFormat(project(CN_THESIS_TEMPLATES.cn_thesis.content), DEFAULT_THESIS_FORMAT_RULES)
    expect(report.issues.filter((issue) => issue.severity !== 'info')).toEqual([])
    expect(report.stats.figureCount).toBe(1)
    expect(report.stats.tableCount).toBe(1)
  })

  it('开题报告 template passes the proposal profile', () => {
    const report = checkLatexFormat(project(CN_THESIS_TEMPLATES.cn_proposal.content), resolveFormatRules('开题报告'))
    expect(report.issues.filter((issue) => issue.severity !== 'info')).toEqual([])
  })
})

describe('checkLatexFormat', () => {
  const BROKEN = `\\documentclass[11pt]{article}
\\usepackage[margin=2cm]{geometry}
\\bibliographystyle{plain}
\\begin{document}
\\begin{abstract}只有中文摘要\\end{abstract}
关键词：甲；乙
\\section{引言}
\\subsubsection{跳级}
见 \\cite{known,ghost}。
\\begin{figure}
\\caption{图题在上}
\\includegraphics{a.png}
\\label{fig:a}
\\end{figure}
\\begin{table}
\\begin{tabular}{c}x\\end{tabular}
\\caption*{无编号}
\\end{table}
\\bibliography{references}
\\end{document}`

  it('flags structure, float, citation and page problems', () => {
    const report = checkLatexFormat(
      project(BROKEN, {}, '@article{known, title={Known}, author={A}, journal={J}, year={2020}}'),
      DEFAULT_THESIS_FORMAT_RULES
    )
    const rules = rulesOf(report)
    expect(rules).toEqual(
      expect.arrayContaining([
        'page.paper',
        'page.margins',
        'page.fontSize',
        'abstract.en',
        'keywords.count',
        'toc',
        'acknowledgements',
        'headings.gap',
        'floats.captionPosition',
        'floats.referenced',
        'floats.numbered',
        'floats.label',
        'citations.defined',
        'citations.style',
        'citations.gbtFields'
      ])
    )
    expect(rules).not.toContain('abstract.zh')
    expect(report.summary.errors).toBeGreaterThan(0)
    const undefinedCite = report.issues.find((issue) => issue.rule === 'citations.defined')
    expect(undefinedCite?.message).toContain('ghost')
    expect(report.issues.find((issue) => issue.rule === 'headings.gap')?.location).toBe('main.tex:8')
  })

  it('reads chapters from \\input files and accepts school overrides', () => {
    const main = `\\documentclass[a4paper,12pt]{report}
\\usepackage[top=3cm,bottom=2.5cm,left=3cm,right=2.5cm]{geometry}
\\begin{document}
\\input{chapters/one}
\\end{document}`
    const report = checkLatexFormat(
      project(main, { 'chapters/one.tex': '\\chapter{一}\\section{二}\\subsection{三}\\subsubsection{四}' }),
      resolveFormatRules(undefined, { page: { marginsCm: { top: 3 } }, headings: { maxDepth: 3 } })
    )
    const rules = rulesOf(report)
    expect(rules).not.toContain('page.margins')
    expect(rules).not.toContain('page.fontSize')
    expect(report.issues.find((issue) => issue.rule === 'headings.maxDepth')?.location).toBe('one.tex:1')
  })

  it('parses geometry units', () => {
    expect(parseGeometryOptions('a4paper, hmargin=25mm, vmargin={1in}, top=72.27pt')).toEqual({
      paper: 'a4',
      margins: { left: 2.5, right: 2.5, top: 2.54, bottom: 2.54 }
    })
  })

  it('checks GB/T type markers in thebibliography', () => {
    const report = checkLatexFormat(
      project(`\\documentclass{ctexart}
\\begin{document}\\cite{a}\\cite{b}
\\begin{thebibliography}{9}
\\bibitem{a} 张三. 题目[J]. 期刊, 2020, 1(2): 3-4.
\\bibitem{b} Li S. Title. Journal, 2021.
\\bibitem{c} 未引用[M]. 北京: 出版社, 2019.
\\end{thebibliography}\\end{document}`),
      DEFAULT_THESIS_FORMAT_RULES
    )
    const markers = report.issues.filter((issue) => issue.rule === 'citations.gbtTypeMarker')
    expect(markers.map((issue) => issue.message)).toEqual([expect.stringContaining('参考文献 b ')])
    expect(report.issues.some((issue) => issue.rule === 'citations.cited' && issue.message.includes('c'))).toBe(true)
    expect(rulesOf(report)).not.toContain('citations.style')
  })
})

describe('checkPlainTextFormat (Word text)', () => {
  const TEXT = [
    '摘  要',
    '本文研究……',
    '关键词：甲；乙；丙',
    'Abstract',
    'This thesis ...',
    'Key words: a; b; c',
    '目  录',
    '第1章 绪论',
    '1.1 研究背景',
    '1.3 研究内容',
    '如图1-1所示，结果见[1]和[2-3]。',
    '图1-1 系统框架',
    '表1-1 参数设置',
    '1.1.1.1.1 太深的标题',
    '参考文献',
    '[1] 张三. 题目[J]. 期刊, 2020.',
    '[2] Li S. Title. Journal, 2021.',
    '[4] 王五. 书名[M]. 北京: 出版社, 2019.',
    '致  谢',
    '感谢……'
  ].join('\n')

  it('checks numbering, captions, citations and front matter from text', () => {
    const report = checkPlainTextFormat(TEXT, DEFAULT_THESIS_FORMAT_RULES)
    const messages = report.issues.map((issue) => `${issue.rule}|${issue.message}`)
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.stringContaining('headings.sequence|"1.3 研究内容" 编号不连续，按顺序应为 1.2'),
        expect.stringContaining('headings.maxDepth|'),
        expect.stringContaining('floats.referenced|表1-1'),
        expect.stringContaining('citations.defined|正文引用了 [3]'),
        expect.stringContaining('citations.cited|参考文献 [4]'),
        expect.stringContaining('citations.gbtTypeMarker|参考文献 [2]')
      ])
    )
    expect(messages.some((message) => message.startsWith('floats.referenced|图1-1'))).toBe(false)
    expect(messages.some((message) => message.startsWith('abstract.'))).toBe(false)
    expect(messages.some((message) => message.startsWith('keywords'))).toBe(false)
    expect(messages.some((message) => message.startsWith('acknowledgements'))).toBe(false)
  })
})
