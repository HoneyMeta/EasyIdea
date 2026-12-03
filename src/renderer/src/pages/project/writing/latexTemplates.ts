import { CN_THESIS_TEMPLATES } from './cnThesisTemplates'

export type LatexTemplateSource = 'builtin' | 'texdist' | 'custom'

export interface LatexTemplateOption {
  id: string
  name: string
  source: LatexTemplateSource
  recipe?: string
  category?: string
  clsFile?: string
  templateDir?: string
  entryTexPath?: string
}

export const LATEX_TEMPLATES: Record<string, { name: string; content: string; recipe?: string }> = {
  ieee_journal: {
    name: 'IEEE Transactions/Journal',
    content: `\\documentclass[journal]{IEEEtran}
\\usepackage{cite}
\\usepackage{amsmath,amssymb,amsfonts}
\\usepackage{graphicx}
\\usepackage{textcomp}
\\usepackage{xcolor}
\\usepackage{balance}

\\begin{document}

\\title{Paper Title}

\\author{First Author,~\\IEEEmembership{Member,~IEEE,}
        Second Author,~\\IEEEmembership{Fellow,~IEEE}
\\thanks{Manuscript received XXX; revised XXX.}
\\thanks{F. Author is with the Department of XXX, University, City, Country (e-mail: author@example.com).}}

\\markboth{IEEE TRANSACTIONS ON XXX, VOL. XX, NO. X, MONTH YEAR}
{Author: Paper Title}

\\maketitle

\\begin{abstract}
Your abstract here (100-200 words).
\\end{abstract}

\\begin{IEEEkeywords}
keyword1, keyword2, keyword3, keyword4, keyword5
\\end{IEEEkeywords}

\\section{Introduction}
\\IEEEPARstart{T}{his} is the introduction.

\\section{Related Work}
Related work section.

\\section{Proposed Method}
Your methodology.

\\section{Experiments}
Experimental results.

\\section{Conclusion}
Your conclusions.

\\section*{Acknowledgment}
The authors would like to thank...

\\bibliographystyle{IEEEtran}
\\bibliography{references}

\\begin{IEEEbiography}[]{Author Name}
Biography text.
\\end{IEEEbiography}

\\end{document}
`
  },
  ieee: {
    name: 'IEEE Conference',
    content: `\\documentclass[conference]{IEEEtran}
\\usepackage{cite}
\\usepackage{amsmath,amssymb,amsfonts}
\\usepackage{graphicx}
\\usepackage{textcomp}
\\usepackage{xcolor}

\\begin{document}

\\title{Paper Title}

\\author{\\IEEEauthorblockN{Author Name}
\\IEEEauthorblockA{\\textit{Affiliation} \\
City, Country \\
email@example.com}}

\\maketitle

\\begin{abstract}
Your abstract here.
\\end{abstract}

\\section{Introduction}
Introduction.

\\section{Method}
Method.

\\section{Results}
Results.

\\bibliographystyle{IEEEtran}
\\bibliography{references}

\\end{document}
`
  },
  acm: {
    name: 'ACM Proceedings',
    content: `\\documentclass[sigconf]{acmart}
\\begin{document}
\\title{Paper Title}
\\author{Author Name}
\\affiliation{\\institution{Institution Name}}
\\email{author@example.com}
\\begin{abstract}
Abstract.
\\end{abstract}
\\maketitle
\\section{Introduction}
Introduction.
\\section{Method}
Method.
\\section{Experiments}
Experiments.
\\section{Conclusion}
Conclusion.
\\bibliographystyle{ACM-Reference-Format}
\\bibliography{references}
\\end{document}
`
  },
  springer: {
    name: 'Springer LNCS',
    content: `\\documentclass[runningheads]{llncs}
\\usepackage{graphicx}
\\begin{document}
\\title{Paper Title}
\\author{Author Name}
\\institute{Institution}
\\maketitle
\\begin{abstract}
Abstract.
\\keywords{keyword1 \\and keyword2}
\\end{abstract}
\\section{Introduction}
Introduction.
\\section{Method}
Method.
\\section{Results}
Results.
\\section{Conclusion}
Conclusion.
\\bibliographystyle{splncs04}
\\bibliography{references}
\\end{document}
`
  },
  elsevier: {
    name: 'Elsevier Article',
    content: `\\documentclass[preprint,12pt]{elsarticle}
\\begin{document}
\\begin{frontmatter}
\\title{Paper Title}
\\author{Author Name}
\\address{Institution}
\\begin{abstract}
Abstract.
\\end{abstract}
\\begin{keyword}
keyword1 \\sep keyword2
\\end{keyword}
\\end{frontmatter}
\\section{Introduction}
Introduction.
\\section{Method}
Method.
\\section{Results}
Results.
\\section{Conclusion}
Conclusion.
\\bibliographystyle{elsarticle-num}
\\bibliography{references}
\\end{document}
`
  },
  plain: {
    name: 'Plain Article',
    recipe: 'xelatex',
    content: `\\documentclass[12pt]{article}
\\usepackage[UTF8]{ctex}
\\usepackage{amsmath,amssymb,graphicx,booktabs}
\\usepackage[a4paper,margin=1in]{geometry}

\\title{Paper Title}
\\author{Author Name}
\\date{\\today}

\\begin{document}
\\maketitle

\\begin{abstract}
Abstract.
\\end{abstract}

\\section{Introduction}
Introduction.

\\section{Related Work}
Related work.

\\section{Method}
Method.

\\section{Experiments}
Experiments.

\\section{Conclusion}
Conclusion.

\\bibliographystyle{plain}
\\bibliography{references}

\\end{document}
`
  },
  ctex_article: {
    name: 'Chinese CTeX Article',
    recipe: 'xelatex',
    content: `\\documentclass[12pt]{ctexart}
\\usepackage{amsmath,amssymb,graphicx,booktabs}
\\usepackage[a4paper,margin=1in]{geometry}

\\title{论文标题}
\\author{作者姓名}
\\date{\\today}

\\begin{document}
\\maketitle

\\begin{abstract}
摘要。
\\end{abstract}

\\section{引言}
引言。

\\section{相关工作}
相关工作。

\\section{方法}
方法。

\\section{实验}
实验。

\\section{结论}
结论。

\\bibliographystyle{plain}
\\bibliography{references}

\\end{document}
`
  },
  ...CN_THESIS_TEMPLATES
}

export function buildWritableLatexTemplateList() {
  return Object.entries(LATEX_TEMPLATES).map(([id, template]) => ({
    id,
    name: template.name,
    recipe: template.recipe || 'xelatex',
    source: 'builtin'
  })) as LatexTemplateOption[]
}

export function resolveLatexTemplateDisplayName(
  templateId?: string | null,
  externalTemplates: LatexTemplateOption[] = []
): string {
  const normalizedTemplateId = String(templateId || '').trim()
  if (!normalizedTemplateId) {
    return LATEX_TEMPLATES.plain.name
  }

  if (LATEX_TEMPLATES[normalizedTemplateId]) {
    return LATEX_TEMPLATES[normalizedTemplateId].name
  }

  const externalTemplate = externalTemplates.find((template) => template.id === normalizedTemplateId)
  if (externalTemplate?.name) {
    return externalTemplate.name
  }

  if (normalizedTemplateId.startsWith('texdist:')) {
    return normalizedTemplateId.replace('texdist:', '')
  }

  if (normalizedTemplateId.startsWith('custom:')) {
    return normalizedTemplateId.replace('custom:', '')
  }

  return normalizedTemplateId
}

function normalizeRendererPath(value?: string | null): string {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/\/$/, '')
}

export async function materializeCustomLatexTemplate(
  template: LatexTemplateOption,
  targetDir: string,
  fallbackContent = LATEX_TEMPLATES.plain.content
): Promise<void> {
  if (template.source !== 'custom' || !template.templateDir) {
    throw new Error(`Template ${template.id} is not a custom project template`)
  }

  const templateDir = normalizeRendererPath(template.templateDir)
  const destinationDir = normalizeRendererPath(targetDir)
  if (!templateDir || !destinationDir) {
    throw new Error('Template directory and target directory are required')
  }

  const sourceEntries =
    (await window.api.file.listDirectory(templateDir, {
      includeDirectories: true,
      includeFiles: true,
      includeHidden: true
    })) || []

  if (sourceEntries.length > 0) {
    await window.api.file.copyExternalEntries(sourceEntries, destinationDir, 'overwrite')
  }

  const targetMainTexPath = `${destinationDir}/main.tex`
  const normalizedEntryTexPath = normalizeRendererPath(template.entryTexPath)
  const copiedEntryTexPath =
    normalizedEntryTexPath && normalizedEntryTexPath.startsWith(`${templateDir}/`)
      ? `${destinationDir}${normalizedEntryTexPath.slice(templateDir.length)}`
      : normalizedEntryTexPath

  if (copiedEntryTexPath && copiedEntryTexPath !== targetMainTexPath) {
    const entryContent = await window.api.fs.readText(copiedEntryTexPath).catch(() => '')
    if (entryContent.trim()) {
      await window.api.file.write(targetMainTexPath, entryContent)
      return
    }
  }

  const hasMainTex = await window.api.file.exists(targetMainTexPath).catch(() => false)
  if (!hasMainTex) {
    await window.api.file.write(targetMainTexPath, fallbackContent)
  }
}
