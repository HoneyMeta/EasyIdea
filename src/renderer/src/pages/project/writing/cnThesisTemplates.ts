/**
 * 中文学位论文与开题报告模板（ctexbook / ctexart，xelatex 编译）。
 * 版面取常见高校要求（A4、上下 2.5 cm、左 3 cm、右 2.5 cm、正文小四），参考文献按 GB/T 7714（gbt7714 宏包）。
 * 各校规范不同，封面字段与版面以学校撰写规范为准；格式检查用的默认规则见 thesisFormatCheck.ts。
 */
export const CN_THESIS_TEMPLATES: Record<string, { name: string; content: string; recipe?: string }> = {
  cn_thesis: {
    name: '学位论文（中文，通用）',
    recipe: 'xelatex',
    content: `\\documentclass[a4paper,zihao=-4,openany,oneside]{ctexbook}
\\usepackage[top=2.5cm,bottom=2.5cm,left=3cm,right=2.5cm]{geometry}
\\usepackage{amsmath,amssymb}
\\usepackage{graphicx}
\\usepackage{booktabs}
\\usepackage{caption}
\\usepackage[numbers,sort&compress]{natbib}
\\usepackage{gbt7714}
\\usepackage[hidelinks]{hyperref}

% 行距约等于 Word 的 1.5 倍行距，按学校要求调整
\\linespread{1.3}
\\captionsetup{labelsep=space}
\\ctexset{chapter/format=\\centering\\heiti\\zihao{3}}

% ==================== 封面信息（按实际填写）====================
\\newcommand{\\thesistitle}{论文题目}
\\newcommand{\\thesisentitle}{English Title of the Thesis}
\\newcommand{\\thesisauthor}{作者姓名}
\\newcommand{\\thesissupervisor}{指导教师姓名\\quad 职称}
\\newcommand{\\thesismajor}{学科专业名称}
\\newcommand{\\thesisschool}{学院名称}
\\newcommand{\\thesisdegree}{硕士}
\\newcommand{\\thesisdate}{\\today}

\\begin{document}

% ==================== 封面 ====================
\\begin{titlepage}
\\centering
\\vspace*{2cm}
{\\zihao{2}\\heiti 学校名称\\par}
\\vspace{1cm}
{\\zihao{1}\\heiti \\thesisdegree 学位论文\\par}
\\vspace{2.5cm}
{\\zihao{2}\\heiti \\thesistitle\\par}
\\vspace{0.6cm}
{\\zihao{3} \\thesisentitle\\par}
\\vfill
\\begin{tabular}{rl}
作\\hspace{2em}者： & \\thesisauthor \\\\[4pt]
指导教师： & \\thesissupervisor \\\\[4pt]
学科专业： & \\thesismajor \\\\[4pt]
所在学院： & \\thesisschool \\\\[4pt]
完成日期： & \\thesisdate \\\\
\\end{tabular}
\\vspace{2cm}
\\end{titlepage}

\\frontmatter
\\pagenumbering{Roman}

% ==================== 中文摘要 ====================
\\chapter*{摘\\quad 要}
\\addcontentsline{toc}{chapter}{摘要}
摘要正文：研究背景与问题、研究方法、主要结果与结论。

\\vspace{1em}
\\noindent\\textbf{关键词：}关键词一；关键词二；关键词三

% ==================== 英文摘要 ====================
\\chapter*{Abstract}
\\addcontentsline{toc}{chapter}{Abstract}
English abstract.

\\vspace{1em}
\\noindent\\textbf{Key words:} keyword one; keyword two; keyword three

% ==================== 目录 ====================
\\tableofcontents

\\mainmatter

% ==================== 正文 ====================
\\chapter{绪论}
\\section{研究背景与意义}
研究背景。

\\section{国内外研究现状}
研究现状（引用文献时键名与 references.bib 中的条目一致）。

\\section{主要研究内容}
本文的研究内容与章节安排。

\\chapter{相关理论与方法}
\\section{基本概念}
相关理论。

\\chapter{研究方法}
\\section{总体框架}
方法框架见图~\\ref{fig:framework}。

\\begin{figure}[htbp]
\\centering
\\fbox{\\parbox[c][4cm][c]{0.8\\textwidth}{\\centering 此处插入图片}}
\\caption{方法总体框架}
\\label{fig:framework}
\\end{figure}

\\section{实验设置}
实验参数见表~\\ref{tab:settings}。

\\begin{table}[htbp]
\\centering
\\caption{实验参数设置}
\\label{tab:settings}
\\begin{tabular}{lc}
\\toprule
参数 & 取值 \\\\
\\midrule
参数一 & -- \\\\
参数二 & -- \\\\
\\bottomrule
\\end{tabular}
\\end{table}

\\chapter{实验结果与分析}
\\section{结果}
实验结果。

\\section{讨论}
结果讨论。

\\chapter{总结与展望}
\\section{工作总结}
总结。

\\section{不足与展望}
展望。

% ==================== 参考文献（GB/T 7714） ====================
\\bibliographystyle{gbt7714-numerical}
\\bibliography{references}

% ==================== 致谢 ====================
\\chapter*{致\\quad 谢}
\\addcontentsline{toc}{chapter}{致谢}
致谢内容。

% ==================== 附录 ====================
\\appendix
\\chapter{补充材料}
附录内容。

\\end{document}
`
  },
  cn_proposal: {
    name: '开题报告（中文）',
    recipe: 'xelatex',
    content: `\\documentclass[a4paper,zihao=-4]{ctexart}
\\usepackage[top=2.5cm,bottom=2.5cm,left=3cm,right=2.5cm]{geometry}
\\usepackage{amsmath,amssymb}
\\usepackage{graphicx}
\\usepackage{booktabs}
\\usepackage[numbers,sort&compress]{natbib}
\\usepackage{gbt7714}
\\usepackage[hidelinks]{hyperref}

\\linespread{1.3}

\\title{\\heiti 开题报告：论文题目}
\\author{姓名 \\quad 学号 \\quad 学科专业 \\\\ 指导教师：姓名}
\\date{\\today}

\\begin{document}
\\maketitle

\\section{选题背景与意义}
研究问题的来源、背景，理论意义与应用价值。

\\section{国内外研究现状}
\\subsection{研究现状}
按主题梳理已有工作（引用文献时键名与 references.bib 中的条目一致）。

\\subsection{存在的问题}
现有研究的不足，以及本课题要解决的问题。

\\section{研究目标与研究内容}
\\subsection{研究目标}
研究目标。

\\subsection{研究内容}
具体研究内容。

\\subsection{拟解决的关键问题}
关键问题。

\\section{研究方法与技术路线}
技术路线。

\\section{可行性分析}
理论、技术、条件等方面的可行性。

\\section{预期成果与创新点}
预期成果与可能的创新点。

\\section{研究计划与进度安排}

\\begin{table}[htbp]
\\centering
\\caption{研究进度安排}
\\label{tab:schedule}
\\begin{tabular}{ll}
\\toprule
时间 & 工作内容 \\\\
\\midrule
起止时间 & 工作内容 \\\\
\\bottomrule
\\end{tabular}
\\end{table}

进度安排见表~\\ref{tab:schedule}。

\\bibliographystyle{gbt7714-numerical}
\\bibliography{references}

\\end{document}
`
  }
}
