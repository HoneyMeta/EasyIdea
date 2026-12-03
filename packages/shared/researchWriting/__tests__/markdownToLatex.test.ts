import { describe, expect, it } from 'vitest'

import { convertInlineMarkdown, markdownToLatexBody, markdownToLatexDocument } from '../markdownToLatex'

describe('markdownToLatex', () => {
  it('escapes special characters but keeps math and cite commands', () => {
    expect(convertInlineMarkdown('Acc 95% & cost $5 \\cite{a,b} with $x_1^2$ and a_b')).toBe(
      'Acc 95\\% \\& cost \\$5 \\cite{a,b} with $x_1^2$ and a\\_b'
    )
  })

  it('converts emphasis, code and links', () => {
    expect(convertInlineMarkdown('**bold** and *it* `a_b` [site](https://x.org/a%20b)')).toBe(
      '\\textbf{bold} and \\emph{it} \\texttt{a\\_b} \\href{https://x.org/a\\%20b}{site}'
    )
  })

  it('converts headings, lists, quotes and tables', () => {
    const body = markdownToLatexBody(
      [
        '# Reviewer 1',
        '',
        '> Comment 1.1: The baseline',
        '> is weak.',
        '',
        '- first',
        '- second',
        '',
        '1. one',
        '2. two',
        '',
        '| Method | Acc |',
        '|---|---:|',
        '| Ours | 0.9 |',
        '',
        'Plain paragraph',
        'continues here.'
      ].join('\n'),
      { unnumberedHeadings: true }
    )
    expect(body).toContain('\\section*{Reviewer 1}')
    expect(body).toContain('\\begin{quote}\nComment 1.1: The baseline is weak.\n\\end{quote}')
    expect(body).toContain('\\begin{itemize}\n  \\item first\n  \\item second\n\\end{itemize}')
    expect(body).toContain('\\begin{enumerate}\n  \\item one\n  \\item two\n\\end{enumerate}')
    expect(body).toContain('Method & Acc \\\\\n\\midrule\nOurs & 0.9 \\\\')
    expect(body).toContain('Plain paragraph continues here.')
  })

  it('wraps a standalone document and picks ctexart for Chinese', () => {
    expect(markdownToLatexDocument('正文', '审稿回复')).toContain('\\documentclass[11pt,a4paper]{ctexart}')
    const english = markdownToLatexDocument('Body', 'Response')
    expect(english).toContain('{article}')
    expect(english).toContain('\\title{Response}')
    expect(english.trim().endsWith('\\end{document}')).toBe(true)
  })
})
