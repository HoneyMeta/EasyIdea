/**
 * Writing Page - One-Click Writing (LaTeX)
 * LaTeX editor + live PDF preview + templates + child items + snapshots + AI assistant
 */
import { loggerService } from '@logger'
import {
  ArrowsClockwise,
  Check,
  Eye,
  EyeSlash,
  File,
  FileArrowUp,
  FileCode,
  FilePlus,
  FileText,
  FloppyDisk,
  Folder,
  FolderOpen,
  Layout,
  MagnifyingGlass,
  Play,
  Plus,
  Sparkle,
  Stack,
  Star,
  Terminal,
  Trash,
  X
} from '@phosphor-icons/react'
import type { CodeEditorHandles } from '@renderer/components/CodeEditor'
import CodeEditor from '@renderer/components/CodeEditor'
import EmptyStateIllustration from '@renderer/components/EmptyStateIllustration'
import PageLoading from '@renderer/components/PageLoading'
import {
  type PdfAiChangeRecord,
  type PdfAnnotationRecord,
  PdfPreview,
  type PdfPreviewSelectionPayload
} from '@renderer/components/Preview'
import {
  addPdfAnnotationComment,
  buildPdfAnnotationAnchorKey,
  deletePdfAnnotationComment,
  filterPdfAiChangesByPath,
  filterPdfAnnotationsByPath,
  parsePdfAiChangesJson,
  parsePdfAnnotationsJson,
  removePdfAiChangesByIds,
  serializePdfAiChanges,
  serializePdfAnnotations,
  setPdfAnnotationsApplyState,
  updatePdfAnnotationComment,
  upsertPdfAnnotation
} from '@renderer/components/Preview/pdfAnnotationUtils'
import { isWin } from '@renderer/config/constant'
import { useRouteActivity } from '@renderer/context/RouteActivityContext'
import { db } from '@renderer/databases'
import { resolveGitFileStatus, useGitFileStatuses } from '@renderer/hooks/useGitFileStatuses'
import { useProject } from '@renderer/hooks/useProjects'
import { useShortcut } from '@renderer/hooks/useShortcuts'
import { useTour } from '@renderer/hooks/useTour'
import { buildGitFileMenuItems } from '@renderer/pages/project/shared/gitFileMenu'
import {
  getWorkingFileDiffSavedDetail,
  WORKING_FILE_DIFF_SAVED_EVENT
} from '@renderer/pages/project/shared/workingFileDiffEvents'
import { toFileRenderUri } from '@renderer/services/AssetReferenceService'
import {
  BUILTIN_DOCX_WORKBENCH_LIVE_SKILL_FILENAME,
  BUILTIN_WRITING_WORKFLOW_SKILL_FILENAME,
  ensureBuiltInModuleSkills
} from '@renderer/services/BuiltInSkillService'
import { resolveWritingFocusItemId } from '@renderer/services/docxOpen/docxOpenRouting'
import { EasyIdeaAiService } from '@renderer/services/EasyIdeaAiService'
import { startResearchClawLatexInstallTask } from '@renderer/services/ResearchClawLaTeXInstallService'
import {
  applyStayContextEntity,
  resolveResearchClawStayContext
} from '@renderer/services/ResearchClawStayContextService'
import type { SlashReferenceIndexItem } from '@renderer/services/SlashReferenceService'
import { getWritingTourSteps } from '@renderer/services/tour'
import { ensureProjectMainWritingItem, getPrimaryWritingItemSettingKey } from '@renderer/services/WritingItemService'
import WritingWorkspaceFocusService, {
  type WritingWorkspaceFocusRequest
} from '@renderer/services/WritingWorkspaceFocusService'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import { setResearchClawTaskState } from '@renderer/store/researchClaw'
import { setWorkspaceContext } from '@renderer/store/workspaceContext'
import type { WritingItem } from '@renderer/types/easyidea'
import type { NotesTreeNode } from '@renderer/types/note'
import type { SelectedSkillReference } from '@renderer/types/plugin'
import type { OpenCodeReview, OpenCodeReviewDiff } from '@renderer/utils/opencodeMessageParts'
import { resolveOpenCodeReviewTargetLine } from '@renderer/utils/openCodeReviewNavigation'
import type { FileChangeEvent } from '@shared/config/types'
import { buildPdfAnnotationApplyPrompt, type PdfAnnotationApplyContext } from '@shared/writingPdfPreview'
import {
  App as AntdApp,
  Button,
  Dropdown,
  Empty,
  Form,
  Input,
  type MenuProps,
  message,
  Modal,
  Popconfirm,
  Segmented,
  Select,
  Space,
  Splitter,
  Tooltip
} from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import type { FC } from 'react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import styled, { createGlobalStyle } from 'styled-components'
import { v4 as uuid } from 'uuid'

import { CrossGenerateButton, type CrossGeneratePromptRequest } from '../cross-generate'
import { addToDataHub, getFirstLineContent, updateDataHub } from '../datahub/datahubContextMenu'
import { buildDatahubImageAssistantContextPrompt, DATAHUB_IMAGE_WORKFLOW_SKILL } from '../datahub/datahubImageMode'
import DataHubImageModeToggle from '../datahub/DataHubImageModeToggle'
import type { OpenCodeMessagePart } from '../plan-mode/openCodeMessageParts'
import type { ChatMode } from '../plan-mode/planTypes'
import { pasteClipboardEntriesIntoDirectory, usePasteConflictDialog } from '../shared/filePaste'
import ImageFilePreview from '../shared/ImageFilePreview'
import ModuleChatPanel, { MODULE_CHAT_COLLAPSED_WIDTH, type ModuleChatPanelHandle } from '../shared/ModuleChatPanel'
import {
  ProjectDocumentStore,
  type ProjectEditorViewState,
  type ProjectTextDocument
} from '../shared/projectDocumentStore'
import {
  openProjectEditorTab,
  pickNextProjectEditorTabId,
  pinProjectEditorTab,
  reorderProjectEditorTabs,
  touchProjectEditorTab
} from '../shared/projectEditorSession'
import ProjectEditorTabs from '../shared/ProjectEditorTabs'
import { shouldFocusProjectExplorerPanel } from '../shared/projectExplorerFocus'
import ProjectExplorerPane from '../shared/ProjectExplorerPane'
import ProjectExplorerTree from '../shared/ProjectExplorerTree'
import {
  buildSiblingPath,
  collapseNestedSelectionPaths,
  ensureExpandedForPath,
  findTreeNode,
  getFileNameFromPath,
  getRangeSelectionPaths,
  normalizeTreePath,
  replacePathPrefix,
  sortSelectionPaths,
  type TreeSelectionOptions
} from '../shared/treeUtils'
import { useDeferredModuleChatSend } from '../shared/useDeferredModuleChatSend'
import WorkspaceSearchPanel from '../shared/WorkspaceSearchPanel'
import { CN_THESIS_TEMPLATES } from './cnThesisTemplates'
import { isEIPaperPath } from './eipaper'
import {
  type LatexTemplateOption,
  materializeCustomLatexTemplate,
  resolveLatexTemplateDisplayName
} from './latexTemplates'
import type { WordDocxWorkbenchContext } from './WordDocxWorkbench'
import { getDocxEditorSession, listDocxEditorSessions } from './writingDocxSessionStore'
import {
  canOpenLocalWritingFile,
  getWritingSupportedOpenTypeDescriptions,
  readWritingTextDocument
} from './writingFileOpenSupport'
import type { WritingRewriteKind, WritingRewriteMode } from './writingRewriteShared'
import {
  formatWritingRewriteKind,
  getWritingRewriteSkillReferences,
  writingRewriteModeToLabel,
  writingRewriteModeToPromptValue
} from './writingRewriteShared'
import { isWritingSaveShortcut } from './writingSaveShortcut'

const EIPaperMigrationPrompt = lazy(() => import('./EIPaperMigrationPrompt'))
const WordDocxWorkbench = lazy(() => import('./WordDocxWorkbench'))
const preloadWordDocxWorkbench = () => import('./WordDocxWorkbench')

const TEX_SETUP_MODAL_ROOT_CLASS = 'writing-tex-setup-modal'
const TEX_INSTALL_CONFIRM_ROOT_CLASS = 'writing-tex-install-confirm'
const WRITING_CHAT_PANEL_DEFAULT_WIDTH = 420
const WRITING_CHAT_PANEL_MIN_WIDTH = 300
const logger = loggerService.withContext('WritingPage')

// LaTeX Templates - Journal templates first, then general templates
const LATEX_TEMPLATES: Record<string, { name: string; content: string; recipe?: string }> = {
  // ========== Major Journal Templates ==========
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
\\IEEEauthorblockA{\\textit{Affiliation} \\\\
City, Country \\\\
email@example.com}}

\\maketitle

\\begin{abstract}
This document is a template for LaTeX. Please use it as a guide.
\\end{abstract}

\\begin{IEEEkeywords}
keyword1, keyword2, keyword3
\\end{IEEEkeywords}

\\section{Introduction}
Your introduction here.

\\section{Related Work}
Related work section.

\\section{Method}
Your methodology.

\\section{Experiments}
Experimental results.

\\section{Conclusion}
Your conclusions.

\\bibliographystyle{IEEEtran}
\\bibliography{references}

\\end{document}
`
  },
  elsevier: {
    name: 'Elsevier Journal',
    content: `\\documentclass[preprint,12pt]{elsarticle}
\\usepackage{graphicx}
\\usepackage{amssymb}
\\usepackage{lineno}

\\journal{Journal Name}

\\begin{document}

\\begin{frontmatter}

\\title{Paper Title}

\\author[label1]{Author Name}
\\address[label1]{Affiliation, City, Country}
\\ead{email@example.com}

\\begin{abstract}
Your abstract here.
\\end{abstract}

\\begin{keyword}
keyword1 \\sep keyword2 \\sep keyword3
\\end{keyword}

\\end{frontmatter}

\\linenumbers

\\section{Introduction}
Your introduction.

\\section{Methods}
Your methods.

\\section{Results}
Your results.

\\section{Discussion}
Your discussion.

\\section{Conclusion}
Your conclusions.

\\bibliographystyle{elsarticle-num}
\\bibliography{references}

\\end{document}
`
  },
  aaas_science: {
    name: 'AAAS Science',
    content: `\\documentclass[12pt]{article}
\\usepackage{graphicx}
\\usepackage{amsmath,amssymb}
\\usepackage[numbers,super]{natbib}
\\usepackage{lineno}
\\usepackage{geometry}
\\geometry{letterpaper,margin=1in}

\\title{Paper Title}
\\author{Author Name$^{1*}$, Co-Author$^{2}$ \\\\
\\small $^1$Department, University, City, Country \\\\
\\small $^2$Department, University, City, Country \\\\
\\small $^*$Corresponding author: email@example.com}
\\date{}

\\begin{document}

\\maketitle

\\begin{abstract}
\\textbf{Abstract} (125 words max for research articles)
Your structured abstract here.
\\end{abstract}

\\linenumbers

\\section*{Introduction}
Your introduction.

\\section*{Results}
Your results.

\\section*{Discussion}
Your discussion.

\\section*{Materials and Methods}
Your methods.

\\section*{References and Notes}
\\bibliographystyle{Science}
\\bibliography{references}

\\section*{Acknowledgments}
Acknowledgments here.

\\section*{Supplementary Materials}
List of supplementary materials.

\\end{document}
`
  },
  cell: {
    name: 'Cell/Cell Press',
    content: `\\documentclass[12pt]{article}
\\usepackage{graphicx}
\\usepackage{amsmath,amssymb}
\\usepackage[numbers]{natbib}
\\usepackage{lineno}
\\usepackage{geometry}
\\usepackage{xcolor}
\\geometry{letterpaper,margin=1in}

\\title{\\Large\\textbf{Paper Title}}
\\author{Author Name$^{1,2,*}$, Co-Author$^{2}$ \\\\
\\small $^1$Lead contact \\\\
\\small $^2$Department, University, City, Country \\\\
\\small $^*$Correspondence: email@example.com}
\\date{}

\\begin{document}

\\maketitle

\\section*{Summary}
Your summary (150 words max).

\\section*{Keywords}
keyword1; keyword2; keyword3; keyword4

\\section*{Highlights}
\\begin{itemize}
  \\item First highlight (85 characters max)
  \\item Second highlight
  \\item Third highlight
  \\item Fourth highlight
\\end{itemize}

\\section*{eTOC Blurb}
Brief description for the table of contents (80 words max).

\\linenumbers

\\section*{Introduction}
Your introduction.

\\section*{Results}
Your results.

\\section*{Discussion}
Your discussion.

\\section*{STAR Methods}
\\subsection*{Resource Availability}
\\subsubsection*{Lead Contact}
Corresponding author information.

\\subsubsection*{Materials Availability}
Materials availability statement.

\\subsubsection*{Data and Code Availability}
Data availability statement.

\\subsection*{Experimental Model and Study Participant Details}
Details here.

\\subsection*{Method Details}
Method details.

\\subsection*{Quantification and Statistical Analysis}
Statistical methods.

\\section*{Acknowledgments}
Acknowledgments.

\\section*{Author Contributions}
Contributions.

\\section*{Declaration of Interests}
The authors declare no competing interests.

\\bibliographystyle{cell}
\\bibliography{references}

\\end{document}
`
  },
  pnas: {
    name: 'PNAS',
    content: `\\documentclass[9pt,twocolumn,twoside]{pnas-new}
% Note: Requires pnas-new.cls
\\usepackage{graphicx}
\\usepackage{amsmath,amssymb}

\\templatetype{pnasresearcharticle}

\\title{Paper Title}

\\author[a,1]{First Author}
\\author[b]{Second Author}
\\author[a,2]{Third Author}

\\affil[a]{Department, University, City, Country}
\\affil[b]{Department, University, City, Country}

\\leadauthor{First Author}
\\significancestatement{Significance statement (120 words max).}

\\authorcontributions{Author contributions statement.}
\\authordeclaration{The authors declare no competing interest.}
\\correspondingauthor{\\textsuperscript{1}To whom correspondence should be addressed. E-mail: email@example.com}

\\keywords{keyword1 $|$ keyword2 $|$ keyword3 $|$ keyword4 $|$ keyword5}

\\begin{abstract}
Your abstract (250 words max).
\\end{abstract}

\\dates{This manuscript was compiled on \\today}
\\doi{\\url{www.pnas.org/cgi/doi/10.1073/pnas.XXXXXXXXXX}}

\\begin{document}

\\maketitle
\\thispagestyle{firststyle}
\\ifthenelse{\\boolean{shortarticle}}{\\ifthenelse{\\boolean{singlecolumn}}{\\abscontentformatted}{\\abscontent}}{}

\\dropcap{Y}our introduction starts here.

\\section*{Results}
Your results.

\\section*{Discussion}
Your discussion.

\\section*{Materials and Methods}
Your methods.

\\section*{Acknowledgments}
Acknowledgments.

\\bibliographystyle{pnas}
\\bibliography{references}

\\end{document}
`
  },
  arxiv: {
    name: 'arXiv Preprint',
    content: `\\documentclass[11pt,a4paper]{article}
\\usepackage{graphicx}
\\usepackage{amsmath,amssymb,amsthm}
\\usepackage{hyperref}
\\usepackage{geometry}
\\usepackage{natbib}
\\usepackage{booktabs}
\\usepackage{algorithm}
\\usepackage{algorithmic}
\\geometry{margin=1in}

\\title{Paper Title}
\\author{Author Name\\thanks{email@example.com} \\\\
 Department, University \\\\
 City, Country
\\and
Co-Author \\\\
 Department, University \\\\
 City, Country}
\\date{\\today}

\\begin{document}

\\maketitle

\\begin{abstract}
Your abstract here.
\\end{abstract}

\\section{Introduction}
Your introduction.

\\section{Related Work}
Related work.

\\section{Method}
Your method.

\\section{Experiments}
Experiments and results.

\\section{Conclusion}
Conclusions.

\\section*{Acknowledgments}
Acknowledgments.

\\bibliographystyle{plainnat}
\\bibliography{references}

\\appendix
\\section{Additional Details}
Appendix content.

\\end{document}
`
  },
  neurips: {
    name: 'NeurIPS',
    content: `\\documentclass{article}
\\usepackage[final]{neurips_2024}
% Note: Requires neurips_2024.sty
\\usepackage[utf8]{inputenc}
\\usepackage[T1]{fontenc}
\\usepackage{hyperref}
\\usepackage{url}
\\usepackage{booktabs}
\\usepackage{amsfonts}
\\usepackage{nicefrac}
\\usepackage{microtype}
\\usepackage{graphicx}

\\title{Paper Title}

\\author{
  Author Name \\\\
  Department \\\\
  University \\\\
  \\texttt{email@example.com} \\\\
  \\And
  Co-Author \\\\
  Department \\\\
  University \\\\
  \\texttt{email2@example.com}
}

\\begin{document}

\\maketitle

\\begin{abstract}
Your abstract here.
\\end{abstract}

\\section{Introduction}
Your introduction.

\\section{Related Work}
Related work.

\\section{Method}
Your method.

\\section{Experiments}
Experiments.

\\section{Results}
Results.

\\section{Conclusion}
Conclusions.

\\section*{Acknowledgments}
Acknowledgments (hidden for review).

\\bibliographystyle{plainnat}
\\bibliography{references}

\\appendix
\\section{Supplementary Material}
Supplementary content.

\\end{document}
`
  },
  icml: {
    name: 'ICML',
    content: `\\documentclass{article}
\\usepackage{icml2024}
% Note: Requires icml2024.sty
\\usepackage{amsmath}
\\usepackage{amssymb}
\\usepackage{mathtools}
\\usepackage{amsthm}
\\usepackage[utf8]{inputenc}
\\usepackage[T1]{fontenc}
\\usepackage{hyperref}
\\usepackage{url}
\\usepackage{booktabs}
\\usepackage{graphicx}
\\usepackage{subfigure}
\\usepackage{microtype}

\\icmltitlerunning{Short Title}

\\begin{document}

\\twocolumn[
\\icmltitle{Paper Title}

\\icmlsetsymbol{equal}{*}

\\begin{icmlauthorlist}
\\icmlauthor{Author Name}{inst1}
\\icmlauthor{Co-Author}{inst2}
\\end{icmlauthorlist}

\\icmlaffiliation{inst1}{Department, University, City, Country}
\\icmlaffiliation{inst2}{Department, University, City, Country}

\\icmlcorrespondingauthor{Author Name}{email@example.com}

\\icmlkeywords{keyword1, keyword2, keyword3}

\\vskip 0.3in
]

\\printAffiliationsAndNotice{}

\\begin{abstract}
Your abstract here.
\\end{abstract}

\\section{Introduction}
Your introduction.

\\section{Related Work}
Related work.

\\section{Method}
Your method.

\\section{Experiments}
Experiments.

\\section{Conclusion}
Conclusions.

\\section*{Acknowledgements}
Acknowledgments.

\\bibliography{references}
\\bibliographystyle{icml2024}

\\appendix
\\section{Supplementary Material}
Supplementary content.

\\end{document}
`
  },
  cvpr: {
    name: 'CVPR/ICCV',
    content: `\\documentclass[10pt,twocolumn,letterpaper]{article}
\\usepackage{cvpr}
% Note: Requires cvpr.sty
\\usepackage{graphicx}
\\usepackage{amsmath}
\\usepackage{amssymb}
\\usepackage{booktabs}
\\usepackage{times}
\\usepackage{epsfig}

\\def\\cvprPaperID{****}
\\def\\confName{CVPR}
\\def\\confYear{2024}

\\begin{document}

\\title{Paper Title}

\\author{First Author \\\\
Institution1 \\\\
Address1 \\\\
{\\tt\\small firstauthor@example.com}
\\and
Second Author \\\\
Institution2 \\\\
Address2 \\\\
{\\tt\\small secondauthor@example.com}
}

\\maketitle

\\begin{abstract}
Your abstract here (max 300 words).
\\end{abstract}

\\section{Introduction}
\\label{sec:intro}
Your introduction.

\\section{Related Work}
\\label{sec:related}
Related work.

\\section{Method}
\\label{sec:method}
Your method.

\\section{Experiments}
\\label{sec:experiments}
Experiments.

\\section{Conclusion}
\\label{sec:conclusion}
Conclusions.

{\\small
\\bibliographystyle{ieee_fullname}
\\bibliography{references}
}

\\end{document}
`
  },
  emnlp_acl: {
    name: 'EMNLP/ACL/NAACL',
    content: `\\documentclass[11pt,a4paper]{article}
\\usepackage{acl}
% Note: Requires acl.sty
\\usepackage{times}
\\usepackage{latexsym}
\\usepackage{graphicx}
\\usepackage{amsmath}
\\usepackage{booktabs}
\\usepackage[T1]{fontenc}
\\usepackage[utf8]{inputenc}
\\usepackage{microtype}

\\title{Paper Title}

\\author{First Author \\\\
  Affiliation / Address line 1 \\\\
  Affiliation / Address line 2 \\\\
  \\texttt{email@example.com} \\And
  Second Author \\\\
  Affiliation / Address line 1 \\\\
  Affiliation / Address line 2 \\\\
  \\texttt{email2@example.com}}

\\begin{document}

\\maketitle

\\begin{abstract}
Your abstract here.
\\end{abstract}

\\section{Introduction}
Your introduction.

\\section{Related Work}
Related work.

\\section{Method}
Your method.

\\section{Experiments}
Experiments.

\\section{Results}
Results.

\\section{Conclusion}
Conclusions.

\\section*{Limitations}
Limitations section (required).

\\section*{Ethics Statement}
Ethics considerations.

\\section*{Acknowledgements}
Acknowledgments.

\\bibliographystyle{acl_natbib}
\\bibliography{references}

\\appendix
\\section{Supplementary Material}
Appendix content.

\\end{document}
`
  },
  iclr: {
    name: 'ICLR',
    content: `\\documentclass{article}
\\usepackage{iclr2024_conference}
% Note: Requires iclr2024_conference.sty
\\usepackage{times}
\\usepackage{amsmath,amsfonts,amssymb}
\\usepackage{graphicx}
\\usepackage{booktabs}
\\usepackage{hyperref}
\\usepackage{url}

\\title{Paper Title}

\\author{Author Name$^1$, Co-Author$^2$ \\\\
$^1$University, $^2$University \\\\
\\texttt{\\{author, coauthor\\}@example.com}}

\\newcommand{\\fix}{\\marginpar{FIX}}
\\newcommand{\\new}{\\marginpar{NEW}}

\\begin{document}

\\maketitle

\\begin{abstract}
Your abstract here.
\\end{abstract}

\\section{Introduction}
Your introduction.

\\section{Related Work}
Related work.

\\section{Method}
Your method.

\\section{Experiments}
Experiments.

\\section{Results}
Results.

\\section{Conclusion}
Conclusions.

\\section*{Reproducibility Statement}
Reproducibility details.

\\section*{Ethics Statement}
Ethics considerations.

\\bibliography{references}
\\bibliographystyle{iclr2024_conference}

\\appendix
\\section{Appendix}
Supplementary material.

\\end{document}
`
  },
  aaai: {
    name: 'AAAI',
    content: `\\documentclass[letterpaper]{article}
\\usepackage{aaai24}
% Note: Requires aaai24.sty
\\usepackage{times}
\\usepackage{helvet}
\\usepackage{courier}
\\usepackage[hyphens]{url}
\\usepackage{graphicx}
\\urlstyle{rm}
\\usepackage{amsmath,amsfonts}
\\usepackage{algorithm}
\\usepackage{algorithmic}
\\usepackage{booktabs}

\\pdfinfo{
/Title (Paper Title)
/Author (Author Name)
/Keywords (keyword1, keyword2, keyword3)
}

\\title{Paper Title}
\\author{
    First Author$^1$, Second Author$^2$ \\\\
    $^1$Affiliation 1 \\\\
    $^2$Affiliation 2 \\\\
    email@example.com
}

\\begin{document}

\\maketitle

\\begin{abstract}
Your abstract here.
\\end{abstract}

\\section{Introduction}
Your introduction.

\\section{Related Work}
Related work.

\\section{Method}
Your method.

\\section{Experiments}
Experiments.

\\section{Conclusion}
Conclusions.

\\section*{Acknowledgments}
Acknowledgments.

\\bibliographystyle{aaai24}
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

\\author{Author Name\\inst{1}}
\\institute{Affiliation, City, Country \\\\
\\email{email@example.com}}

\\maketitle

\\begin{abstract}
Your abstract here.
\\keywords{keyword1 \\and keyword2 \\and keyword3}
\\end{abstract}

\\section{Introduction}
Your introduction.

\\section{Related Work}
Related work.

\\section{Proposed Method}
Your method.

\\section{Experiments}
Experiments.

\\section{Conclusion}
Conclusions.

\\bibliographystyle{splncs04}
\\bibliography{references}

\\end{document}
`
  },
  springer_nature: {
    name: 'Springer Nature',
    content: `\\documentclass[sn-mathphys-num]{sn-jnl}
% Note: Requires sn-jnl.cls from Springer
\\usepackage{graphicx}
\\usepackage{multirow}
\\usepackage{amsmath,amssymb,amsfonts}
\\usepackage{amsthm}
\\usepackage{mathrsfs}
\\usepackage[title]{appendix}
\\usepackage{booktabs}

\\jyear{2024}

\\begin{document}

\\title[Short Title]{Full Paper Title}

\\author*[1]{\\fnm{First} \\sur{Author}}\\email{email@example.com}
\\author[2]{\\fnm{Second} \\sur{Author}}

\\affil*[1]{\\orgdiv{Department}, \\orgname{University}, \\orgaddress{\\city{City}, \\country{Country}}}
\\affil[2]{\\orgdiv{Department}, \\orgname{University}, \\orgaddress{\\city{City}, \\country{Country}}}

\\abstract{Your abstract here (150-250 words).}

\\keywords{keyword1, keyword2, keyword3, keyword4, keyword5}

\\maketitle

\\section{Introduction}\\label{sec1}
Your introduction.

\\section{Methods}\\label{sec2}
Your methods.

\\section{Results}\\label{sec3}
Your results.

\\section{Discussion}\\label{sec4}
Your discussion.

\\section{Conclusion}\\label{sec5}
Your conclusions.

\\backmatter

\\bmhead{Supplementary information}
Supplementary information text.

\\bmhead{Acknowledgments}
Acknowledgments.

\\section*{Declarations}

\\begin{itemize}
\\item \\textbf{Funding}: Funding statement
\\item \\textbf{Conflict of interest}: The authors declare no conflict of interest.
\\item \\textbf{Ethics approval}: Ethics approval statement
\\item \\textbf{Data availability}: Data availability statement
\\item \\textbf{Code availability}: Code availability statement
\\item \\textbf{Author contributions}: Author contributions
\\end{itemize}

\\bibliography{references}

\\end{document}
`
  },
  acm: {
    name: 'ACM Conference',
    content: `\\documentclass[sigconf]{acmart}

\\begin{document}

\\title{Paper Title}

\\author{Author Name}
\\affiliation{%
  \\institution{Affiliation}
  \\city{City}
  \\country{Country}}
\\email{email@example.com}

\\begin{abstract}
Your abstract here.
\\end{abstract}

\\keywords{keyword1, keyword2, keyword3}

\\maketitle

\\section{Introduction}
Your introduction.

\\section{Related Work}
Related work.

\\section{Method}
Your method.

\\section{Experiments}
Experiments.

\\section{Conclusion}
Conclusions.

\\bibliographystyle{ACM-Reference-Format}
\\bibliography{references}

\\end{document}
`
  },
  nature: {
    name: 'Nature',
    content: `\\documentclass[12pt]{article}
\\usepackage{graphicx}
\\usepackage{amsmath}
\\usepackage[numbers,super]{natbib}
\\usepackage{lineno}

\\begin{document}

\\title{Paper Title}

\\author{Author Name$^1$}

\\maketitle

\\begin{abstract}
Your abstract (max 150 words).
\\end{abstract}

\\linenumbers

\\section*{Introduction}
Your introduction.

\\section*{Results}
Your results.

\\section*{Discussion}
Your discussion.

\\section*{Methods}
Your methods.

\\section*{References}
\\bibliographystyle{naturemag}
\\bibliography{references}

\\section*{Acknowledgements}
Acknowledgements here.

\\section*{Author contributions}
Contributions here.

\\section*{Competing interests}
The authors declare no competing interests.

\\end{document}
`
  },
  plos: {
    name: 'PLOS ONE',
    content: `\\documentclass[10pt,letterpaper]{article}
\\usepackage{plos2015}
% Note: Requires plos2015.sty or use generic format
\\usepackage{graphicx}
\\usepackage{amsmath,amssymb}
\\usepackage[utf8]{inputenc}
\\usepackage{hyperref}
\\usepackage{lineno}

\\begin{document}
\\vspace*{0.2in}

\\begin{flushleft}
{\\Large\\textbf\\newline{Paper Title}}
\\newline
\\\\
Author Name\\textsuperscript{1*},
Co-Author\\textsuperscript{2}
\\\\
\\textbf{1} Department, University, City, Country
\\\\
\\textbf{2} Department, University, City, Country
\\\\
* Corresponding author: email@example.com
\\end{flushleft}

\\section*{Abstract}
Your abstract here.

\\linenumbers

\\section*{Introduction}
Your introduction.

\\section*{Materials and Methods}
Your methods.

\\section*{Results}
Your results.

\\section*{Discussion}
Your discussion.

\\section*{Conclusion}
Your conclusions.

\\section*{Supporting Information}
Description of supporting information.

\\section*{Acknowledgments}
Acknowledgments.

\\section*{Author Contributions}
\\textbf{Conceptualization}: Author Name.\\\\
\\textbf{Data curation}: Author Name.\\\\
\\textbf{Formal analysis}: Author Name.\\\\
\\textbf{Writing – original draft}: Author Name.\\\\
\\textbf{Writing – review \\& editing}: Author Name, Co-Author.

\\nolinenumbers

\\bibliographystyle{plos2015}
\\bibliography{references}

\\end{document}
`
  },
  rsc: {
    name: 'RSC (Royal Society of Chemistry)',
    content: `\\documentclass[twoside,twocolumn,9pt]{article}
\\usepackage{extsizes}
\\usepackage[super,sort&compress,comma]{natbib}
\\usepackage{graphicx}
\\usepackage{amsmath,amssymb}
\\usepackage{balance}

\\begin{document}

\\title{Paper Title}

\\author{First Author,$^{a}$ Second Author,$^{b}$ and Third Author$^{a,*}$}

\\address{$^a$Department, University, City, Country}
\\address{$^b$Department, University, City, Country}
\\address{$^*$E-mail: email@example.com}

\\begin{abstract}
Your abstract here.
\\end{abstract}

\\section{Introduction}
Your introduction.

\\section{Experimental}
\\subsection{Materials}
Materials description.

\\subsection{Methods}
Methods description.

\\section{Results and Discussion}
Your results and discussion.

\\section{Conclusions}
Your conclusions.

\\section*{Conflicts of interest}
There are no conflicts to declare.

\\section*{Acknowledgements}
Acknowledgements.

\\footnotesize{
\\bibliographystyle{rsc}
\\bibliography{references}
}

\\end{document}
`
  },
  acs: {
    name: 'ACS (American Chemical Society)',
    content: `\\documentclass[journal=jacsat,manuscript=article]{achemso}
% Note: Requires achemso.cls
\\usepackage[version=4]{mhchem}
\\usepackage{graphicx}
\\usepackage{amsmath}

\\author{First Author}
\\affiliation{Department, University, City, Country}
\\email{email@example.com}

\\author{Second Author}
\\affiliation{Department, University, City, Country}

\\title{Paper Title}

\\begin{document}

\\begin{abstract}
Your abstract here.
\\end{abstract}

\\section{Introduction}
Your introduction.

\\section{Experimental Section}
\\subsection{Materials}
Materials.

\\subsection{Synthesis}
Synthesis procedures.

\\subsection{Characterization}
Characterization methods.

\\section{Results and Discussion}
Your results.

\\section{Conclusions}
Conclusions.

\\begin{acknowledgement}
Acknowledgments.
\\end{acknowledgement}

\\begin{suppinfo}
Description of supplementary information.
\\end{suppinfo}

\\bibliography{references}

\\end{document}
`
  },
  wiley: {
    name: 'Wiley Journal',
    content: `\\documentclass[AMS]{WissPub}
% Note: Requires WileyNJD-v2.cls or use generic format
\\usepackage{graphicx}
\\usepackage{amsmath,amssymb}
\\usepackage{booktabs}

\\begin{document}

\\title{Paper Title}

\\author[1]{First Author}
\\author[2]{Second Author}
\\authormark{AUTHOR ET AL.}

\\address[1]{\\orgdiv{Department}, \\orgname{University}, \\orgaddress{City, Country}}
\\address[2]{\\orgdiv{Department}, \\orgname{University}, \\orgaddress{City, Country}}

\\corres{First Author, Department, University, City, Country. Email: email@example.com}

\\abstract{Your abstract here.}

\\keywords{keyword1, keyword2, keyword3, keyword4}

\\maketitle

\\section{Introduction}
Your introduction.

\\section{Methods}
Your methods.

\\section{Results}
Your results.

\\section{Discussion}
Your discussion.

\\section{Conclusion}
Your conclusions.

\\section*{Acknowledgements}
Acknowledgments.

\\section*{Conflict of Interest}
The authors declare no conflict of interest.

\\section*{Data Availability Statement}
Data availability statement.

\\bibliographystyle{wiley}
\\bibliography{references}

\\end{document}
`
  },
  taylor_francis: {
    name: 'Taylor & Francis',
    content: `\\documentclass[\nlargeau,namedate]{interact}
% Note: Requires interact.cls
\\usepackage{graphicx}
\\usepackage{amsmath,amssymb}
\\usepackage{booktabs}
\\usepackage[numbers]{natbib}

\\begin{document}

\\articletype{ORIGINAL RESEARCH ARTICLE}

\\title{Paper Title}

\\author{
\\name{First Author\\textsuperscript{a}\\thanks{Corresponding author. Email: email@example.com} and Second Author\\textsuperscript{b}}
\\affil{\\textsuperscript{a}Department, University, City, Country;
\\textsuperscript{b}Department, University, City, Country}
}

\\maketitle

\\begin{abstract}
Your abstract here.
\\end{abstract}

\\begin{keywords}
keyword1; keyword2; keyword3; keyword4
\\end{keywords}

\\section{Introduction}
Your introduction.

\\section{Methods}
Your methods.

\\section{Results}
Your results.

\\section{Discussion}
Your discussion.

\\section{Conclusion}
Your conclusions.

\\section*{Acknowledgements}
Acknowledgments.

\\section*{Disclosure statement}
No potential conflict of interest was reported by the authors.

\\section*{Funding}
Funding statement.

\\section*{ORCID}
First Author https://orcid.org/0000-0000-0000-0000

\\bibliographystyle{tfnlm}
\\bibliography{references}

\\end{document}
`
  },
  // ========== General Templates ==========
  // ========== General Templates ==========
  plain: {
    name: 'Plain Article',
    recipe: 'xelatex',
    content: `\\documentclass[12pt]{article}
\\usepackage[UTF8]{ctex}
\\usepackage{graphicx}
\\usepackage{amsmath,amssymb}
\\usepackage{hyperref}

\\title{Paper Title}
\\author{Author Name}
\\date{\\today}

\\begin{document}

\\maketitle

\\begin{abstract}
Your abstract here.
\\end{abstract}

\\section{Introduction}
Your introduction.

\\section{Methods}
Your methods.

\\section{Results}
Your results.

\\section{Conclusion}
Your conclusions.

\\bibliographystyle{plain}
\\bibliography{references}

\\end{document}
`
  },
  thesis: {
    name: 'Thesis/Dissertation',
    content: `\\documentclass[12pt,a4paper]{report}
\\usepackage{graphicx}
\\usepackage{amsmath,amssymb}
\\usepackage{hyperref}
\\usepackage{geometry}
\\usepackage{setspace}
\\usepackage{fancyhdr}
\\usepackage{booktabs}
\\usepackage{natbib}
\\geometry{left=3.5cm,right=2.5cm,top=2.5cm,bottom=2.5cm}

\\onehalfspacing

\\begin{document}

\\begin{titlepage}
\\centering
\\vspace*{2cm}
{\\LARGE\\textbf{Thesis Title}\\par}
\\vspace{2cm}
{\\Large A thesis submitted in partial fulfillment of the requirements for the degree of\\par}
\\vspace{1cm}
{\\Large Doctor of Philosophy\\par}
\\vspace{1cm}
{\\large in\\par}
{\\Large Subject Area\\par}
\\vspace{2cm}
{\\Large Author Name\\par}
\\vspace{1cm}
{\\large Department Name\\par}
{\\large University Name\\par}
{\\large City, Country\\par}
\\vspace{2cm}
{\\large \\today\\par}
\\end{titlepage}

\\pagenumbering{roman}

\\chapter*{Abstract}
Your abstract here.

\\chapter*{Acknowledgments}
Your acknowledgments here.

\\tableofcontents
\\listoffigures
\\listoftables

\\chapter{Introduction}
\\pagenumbering{arabic}
Your introduction.

\\section{Background}
Background.

\\section{Research Objectives}
Objectives.

\\section{Thesis Outline}
Outline.

\\chapter{Literature Review}
Literature review.

\\chapter{Methodology}
Methodology.

\\chapter{Results}
Results.

\\chapter{Discussion}
Discussion.

\\chapter{Conclusion}
Conclusions.

\\section{Summary}
Summary.

\\section{Future Work}
Future directions.

\\bibliographystyle{apalike}
\\bibliography{references}

\\appendix
\\chapter{Supplementary Materials}
Appendix content.

\\end{document}
`
  },
  revtex: {
    name: 'APS (Physical Review)',
    content: `\\documentclass[aps,prl,reprint,groupedaddress]{revtex4-2}
\\usepackage{graphicx}
\\usepackage{amsmath,amssymb}
\\usepackage{hyperref}

\\begin{document}

\\title{Paper Title}

\\author{Author Name}
\\affiliation{Department, University, City, Country}
\\email{email@example.com}

\\begin{abstract}
Your abstract here.
\\end{abstract}

\\maketitle

\\section{Introduction}
Your introduction.

\\section{Theory}
Your theoretical framework.

\\section{Results}
Your results.

\\section{Discussion}
Your discussion.

\\section{Conclusion}
Your conclusions.

\\begin{acknowledgments}
Acknowledgments here.
\\end{acknowledgments}

\\bibliography{references}

\\end{document}
`
  },
  ctex_article: {
    name: '中文论文 (ctexart)',
    recipe: 'xelatex',
    content: `\\documentclass[a4paper,12pt]{ctexart}
\\usepackage{graphicx}
\\usepackage{amsmath,amssymb}
\\usepackage{geometry}
\\usepackage{hyperref}
\\usepackage{booktabs}
\\usepackage{float}

\\geometry{left=2.5cm,right=2.5cm,top=2.5cm,bottom=2.5cm}

\\title{论文标题}
\\author{作者姓名\\\\
\\small 单位名称，城市，邮编}
\\date{\\today}

\\begin{document}

\\maketitle

\\begin{abstract}
摘要内容。
\\end{abstract}

{\\noindent\\textbf{关键词：}关键词1；关键词2；关键词3}

\\section{引言}
引言内容。

\\section{相关工作}
相关工作内容。

\\section{方法}
方法内容。

\\section{实验}
实验内容。

\\section{结论}
结论内容。

\\bibliographystyle{plain}
\\bibliography{references}

\\end{document}
`
  },
  // ========== 中文学位论文 / 开题报告 ==========
  ...CN_THESIS_TEMPLATES
}

// Templates for different item types (cover letter, response, supplementary)
const ITEM_TYPE_TEMPLATES: Record<string, { name: string; content: string }> = {
  cover_letter: {
    name: 'Cover Letter',
    content: `\\documentclass[12pt]{letter}
\\usepackage[margin=1in]{geometry}
\\usepackage{hyperref}

\\signature{Author Name}
\\address{Your Affiliation \\\\ Address Line \\\\ City, Country}
\\date{\\today}

\\begin{document}

\\begin{letter}{Editor-in-Chief \\\\ Journal Name \\\\ Address}

\\opening{Dear Editor,}

We would like to submit our manuscript entitled "\\textbf{Paper Title}" for consideration for publication in \\textit{Journal Name}.

\\textbf{Summary:} Briefly describe the main findings and contributions of your paper (2-3 sentences).

\\textbf{Significance:} Explain why this work is important and relevant to the journal's readership (2-3 sentences).

\\textbf{Novelty:} Highlight what is new and original about this work (2-3 sentences).

We confirm that this manuscript has not been published elsewhere and is not under consideration by another journal. All authors have approved the manuscript and agree with its submission.

We suggest the following potential reviewers:
\\begin{enumerate}
  \\item Reviewer Name, Affiliation, email@example.com
  \\item Reviewer Name, Affiliation, email@example.com
\\end{enumerate}

Thank you for considering our manuscript.

\\closing{Sincerely,}

\\end{letter}
\\end{document}
`
  },
  response: {
    name: 'Response Letter',
    content: `\\documentclass[12pt]{article}
\\usepackage[margin=1in]{geometry}
\\usepackage{xcolor}
\\usepackage{hyperref}

\\newcommand{\\reviewer}[1]{\\subsection*{#1}}
\\newcommand{\\comment}[1]{\\textbf{Comment:} \\textit{#1}}
\\newcommand{\\response}[1]{\\textbf{Response:} #1}
\\newcommand{\\change}[1]{\\textcolor{blue}{\\textbf{Change:} #1}}

\\title{Response to Reviewers}
\\author{Author Name}
\\date{\\today}

\\begin{document}

\\maketitle

Dear Editor and Reviewers,

Thank you for the constructive comments and suggestions. We have carefully revised the manuscript accordingly. Below we provide point-by-point responses to each comment.

\\section*{Response to Reviewer 1}

\\comment{The first comment from reviewer 1.}

\\response{Our response to the comment. We have revised the manuscript as suggested.}

\\change{Description of specific changes made in the manuscript (Section X, Page Y).}

\\bigskip

\\comment{The second comment from reviewer 1.}

\\response{Our response to the second comment.}

\\change{Description of changes.}

\\section*{Response to Reviewer 2}

\\comment{The first comment from reviewer 2.}

\\response{Our response.}

\\change{Description of changes.}

\\end{document}
`
  },
  supplementary: {
    name: 'Supplementary Materials',
    content: `\\documentclass[12pt]{article}
\\usepackage{graphicx}
\\usepackage{amsmath,amssymb}
\\usepackage{hyperref}
\\usepackage{booktabs}

\\title{Supplementary Materials for: Paper Title}
\\author{Author Name}
\\date{}

\\begin{document}

\\maketitle

\\appendix

\\section{Additional Experimental Details}
Provide additional details about the experimental setup.

\\section{Additional Results}
Include supplementary figures and tables.

\\begin{table}[h]
\\centering
\\caption{Supplementary Table 1}
\\begin{tabular}{lcc}
\\toprule
Method & Metric 1 & Metric 2 \\\\
\\midrule
Baseline & 0.00 & 0.00 \\\\
Ours & 0.00 & 0.00 \\\\
\\bottomrule
\\end{tabular}
\\end{table}

\\section{Proofs}
Include mathematical proofs if applicable.

\\end{document}
`
  }
}

// Item type labels and icons
const ITEM_TYPE_CONFIG = {
  main: { label: 'Main Paper', color: 'blue', icon: FileText },
  cover_letter: { label: 'Cover Letter', color: 'green', icon: File },
  response: { label: 'Response Letter', color: 'orange', icon: File },
  supplementary: { label: 'Supplementary', color: 'purple', icon: Stack }
}

function getFileName(node: NotesTreeNode): string {
  return node.externalPath.split(/[\\/]/).pop() || node.name
}

function getFileExtension(filePath: string): string {
  return filePath.split('.').pop()?.toLowerCase() || ''
}

function appendFileExtension(fileName: string, extension: string): string {
  const trimmed = fileName.trim()
  const normalizedExtension = extension.startsWith('.') ? extension : `.${extension}`
  return trimmed.toLowerCase().endsWith(normalizedExtension.toLowerCase())
    ? trimmed
    : `${trimmed}${normalizedExtension}`
}

function getRelativeWorkspacePath(filePath: string, workspaceRoot?: string | null): string {
  const normalizedPath = normalizeExternalPath(filePath)
  const normalizedRoot = normalizeExternalPath(workspaceRoot)
  if (!normalizedRoot) {
    return normalizedPath
  }
  return normalizedPath.startsWith(`${normalizedRoot}/`)
    ? normalizedPath.slice(normalizedRoot.length + 1)
    : normalizedPath
}

function isNavigableWritingSourcePath(filePath?: string | null): boolean {
  const ext = getFileExtension(filePath || '')
  return ['tex', 'bib'].includes(ext)
}

const PREVIEWABLE_IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'])
const LAZY_TREE_IGNORED_DIR_NAMES = new Set([
  '.git',
  // EasyIdea/AI 内部目录，不向用户展示
  '.claude',
  '.easyidea',
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache'
])

function isPreviewableImageFile(filePath: string): boolean {
  return PREVIEWABLE_IMAGE_EXTENSIONS.has(getFileExtension(filePath))
}

function getPathName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() || filePath
}

function getFileIcon(fileName: string, isFolder: boolean, expanded?: boolean) {
  if (isFolder) return expanded ? <FolderOpen size={14} /> : <Folder size={14} />
  const ext = getFileExtension(fileName)
  if (ext === 'docx') return <FileText size={14} weight="fill" />
  if (ext === 'eipaper') return <FileText size={14} />
  if (['tex', 'bib', 'cls', 'sty'].includes(ext)) return <FileCode size={14} />
  if (['pdf'].includes(ext)) return <FileText size={14} />
  return <File size={14} />
}

interface OpenFile {
  kind?: 'text' | 'image'
  id: string
  path: string
  name: string
  content: string
  modified: boolean
  lastActiveAt?: number
  mtimeMs?: number
  pinned?: boolean
  preview?: boolean
  size?: number
  url?: string
  viewState?: ProjectEditorViewState
}

type LatexRewriteSelectionPayload = {
  fileName: string
  filePath: string
  from: number
  fromLine: number
  selectedText: string
  to: number
  toLine: number
}

type LatexRewriteDialogState = {
  open: boolean
  selection?: LatexRewriteSelectionPayload
}

type TemplateSwitchDialogState = {
  itemId?: string
  open: boolean
  sourceFileName?: string | null
  sourceFilePath?: string | null
}

const getPrimaryWritingKey = getPrimaryWritingItemSettingKey

const normalizeLineEndings = (value: string) => value.replace(/\r\n/g, '\n')

const WRITING_TEMPLATE_SWITCH_SKILL: SelectedSkillReference = {
  filename: BUILTIN_WRITING_WORKFLOW_SKILL_FILENAME,
  name: '内置 Skill · LaTeX 写作闭环',
  description: '切换文稿模板、迁移内容并编译修复。'
}

const DOCX_DEFAULT_CHAT_SKILL: SelectedSkillReference = {
  filename: BUILTIN_DOCX_WORKBENCH_LIVE_SKILL_FILENAME,
  name: '内置 Skill · DOCX Workbench',
  description: '只操作当前打开的 DOCX session，并以候选批注预览写回修改。'
}

function compactLatexSelectionPreview(text: string, maxLength = 640): string {
  const normalized = text.trim()
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength)}...` : normalized
}

function buildLatexRewritePrompt(params: {
  kinds: WritingRewriteKind[]
  mode: WritingRewriteMode
  notes: string
  selection: LatexRewriteSelectionPayload
}) {
  const kindLines = params.kinds
    .map(
      (kind) =>
        `- ${formatWritingRewriteKind(kind)}：模式 ${writingRewriteModeToLabel(params.mode)}（${writingRewriteModeToPromptValue(kind, params.mode)}）`
    )
    .join('\n')
  const lineRange =
    params.selection.fromLine === params.selection.toLine
      ? `L${params.selection.fromLine}`
      : `L${params.selection.fromLine}-L${params.selection.toLine}`

  return [
    '请处理一秒写作 LaTeX 当前选中文本，并直接写回当前文件。',
    '',
    `文件路径：${params.selection.filePath}`,
    `文件名：${params.selection.fileName}`,
    `选区行：${lineRange}`,
    `选区 offset：${params.selection.from}-${params.selection.to}`,
    `处理目标：\n${kindLines}`,
    params.notes ? `备注：${params.notes}` : '备注：无',
    '',
    '请先调用 file_read_lines 读取选区附近上下文，再使用 file_replace 局部替换。',
    'oldContent 必须优先使用下面的选中文本原文；如果文件内容已经变化，以 file_read_lines 读到的精确片段为准。',
    '只替换选区对应内容，不要重写整篇 main.tex，不要改动未选中的段落，不要只在聊天中输出改写结果。',
    '保持 LaTeX 命令、公式、引用、标签、数据和结论方向不变。',
    '改完后调用 writing_compile_latex 验证；如果编译失败，请根据错误做最小修复。',
    '',
    '选中文本：',
    '```latex',
    params.selection.selectedText,
    '```'
  ].join('\n')
}

const WRITING_ITEM_TYPES: WritingItem['itemType'][] = ['main', 'cover_letter', 'response', 'supplementary']

const normalizeExternalPath = (value?: string | null) => (value || '').replace(/\\/g, '/').replace(/\/+$/, '')

const isPathInsideRoot = (path?: string | null, rootPath?: string | null, includeRoot = true) => {
  const normalizedPath = normalizeExternalPath(path)
  const normalizedRoot = normalizeExternalPath(rootPath)
  if (!normalizedPath || !normalizedRoot) {
    return false
  }
  return includeRoot
    ? normalizedPath === normalizedRoot || normalizedPath.startsWith(`${normalizedRoot}/`)
    : normalizedPath.startsWith(`${normalizedRoot}/`)
}

function getAvailableLatexTemplateById(
  templateId: string,
  scannedTemplates: LatexTemplateOption[]
): LatexTemplateOption | undefined {
  const normalizedTemplateId = String(templateId || '').trim()
  if (!normalizedTemplateId) {
    return undefined
  }

  if (LATEX_TEMPLATES[normalizedTemplateId as keyof typeof LATEX_TEMPLATES]) {
    const template = LATEX_TEMPLATES[normalizedTemplateId as keyof typeof LATEX_TEMPLATES]
    return {
      id: normalizedTemplateId,
      name: template.name,
      recipe: template.recipe || 'xelatex',
      source: 'builtin'
    }
  }

  return scannedTemplates.find((template) => template.id === normalizedTemplateId)
}

function splitLatexTemplateGroups(scannedTemplates: LatexTemplateOption[]) {
  return {
    builtinTemplates: Object.entries(LATEX_TEMPLATES).map(([id, template]) => ({
      label: template.name,
      value: id
    })),
    customTemplates: scannedTemplates
      .filter((template) => template.source === 'custom')
      .map((template) => ({
        label: template.name,
        value: template.id
      })),
    texDistributionTemplates: scannedTemplates
      .filter((template) => template.source !== 'custom')
      .map((template) => ({
        label: `${template.name} (${template.category})`,
        value: template.id
      }))
  }
}

function buildTemplateSwitchPrompt(params: {
  item: WritingItem
  sourceFileName?: string | null
  sourceFilePath?: string | null
  template: LatexTemplateOption
}) {
  const templateSourceLabel =
    params.template.source === 'custom'
      ? '项目自定义模板'
      : params.template.source === 'texdist'
        ? `系统模板（${params.template.category || 'TeX 发行版'}）`
        : '内置模板'

  return [
    '请切换一秒写作文稿模板，并直接调用真实工具完成迁移与编译验证。',
    '',
    `写作子项ID：${params.item.id}`,
    `文稿目录：${params.item.filePath || ''}`,
    `当前模板ID：${params.item.templateId || 'plain'}`,
    `目标模板ID：${params.template.id}`,
    `目标模板名称：${params.template.name}`,
    `模板来源：${templateSourceLabel}`,
    params.sourceFileName ? `触发文件名：${params.sourceFileName}` : null,
    params.sourceFilePath ? `触发文件：${params.sourceFilePath}` : null,
    params.template.templateDir ? `模板目录：${params.template.templateDir}` : null,
    params.template.entryTexPath ? `模板入口 tex：${params.template.entryTexPath}` : null,
    '',
    '必须遵守：',
    '- 先调用 writing_get_items 确认 itemId 和 mainTexPath，再调用 writing_scan_templates 复核目标模板信息。',
    '- 必须调用 writing_set_template 记录新的 templateId，不要只在自然语言里声称已切换。',
    params.template.source === 'builtin'
      ? '- 如需内置模板骨架，可使用 writing_set_template(replaceContent=true) 先写入骨架，再把现有正文迁移进去。'
      : params.template.source === 'custom'
        ? '- 这是项目自定义模板；必要时读取模板目录中的 tex/cls/sty/bib 文件，并把需要的模板骨架同步到当前文稿目录。'
        : '- 这是系统 class 模板；必要时可先生成最小可编译骨架，再把现有正文迁移进去。',
    '- 优先保留现有正文、公式、引用、标签和图片引用，避免无谓删改。',
    '- 完成后调用 writing_compile_latex；若编译失败，只做最小修复直到能给用户可继续编辑的结果。',
    '- 不要只输出操作建议，必须实际调用工具落地。'
  ]
    .filter(Boolean)
    .join('\n')
}

const buildPreviewFileUrl = (filePath: string) => `file://${filePath.split('\\').join('/')}?t=${Date.now()}`

const replaceFileExtension = (filePath: string, nextExtension: string) => {
  const normalizedExtension = nextExtension.startsWith('.') ? nextExtension : `.${nextExtension}`
  const lastSlashIndex = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
  const lastDotIndex = filePath.lastIndexOf('.')
  if (lastDotIndex > lastSlashIndex) {
    return `${filePath.slice(0, lastDotIndex)}${normalizedExtension}`
  }
  return `${filePath}${normalizedExtension}`
}

const previewFileUrlToPath = (fileUrl: string) => fileUrl.split('?')[0].slice('file://'.length)

const PDF_ANNOTATION_APPLY_SKILL_REFERENCES: SlashReferenceIndexItem[] = [
  {
    key: 'skills:global:builtin-writing-workflow:pdf-annotation-apply',
    moduleType: 'skills',
    itemId: 'builtin-writing-workflow',
    title: '内置 Skill · LaTeX 写作闭环',
    subtitle: '全局 Skill',
    description: '按写作模块闭环修改 TeX、编译 PDF 并继续修复。',
    scope: 'global',
    filename: 'builtin-writing-workflow'
  }
]

function getPdfAnnotationApplySkillReferences(): SlashReferenceIndexItem[] {
  return PDF_ANNOTATION_APPLY_SKILL_REFERENCES.map((reference) => ({ ...reference }))
}

function buildPdfAnnotationApplyMessage(
  annotations: PdfAnnotationRecord[],
  options?: { itemId?: string | null; pdfPath?: string | null }
): string {
  return buildPdfAnnotationApplyPrompt(
    annotations.map((annotation) => ({
      id: annotation.id,
      sourceLabel: annotation.sourceLabel || `${annotation.pdfPath}:P${annotation.pageNumber}`,
      text: annotation.text,
      comments: annotation.comments.map((comment) => comment.content)
    })),
    {
      itemId: options?.itemId,
      pdfPath: options?.pdfPath,
      commitToolName: 'writing_commit_pdf_annotation_changes'
    }
  )
}

function parseJsonRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }

  if (typeof value !== 'string') {
    return null
  }

  const candidate = value.trim()
  if (!candidate) {
    return null
  }

  try {
    const parsed = JSON.parse(candidate)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function isPdfAnnotationCommitToolName(toolName: unknown) {
  const normalized = String(toolName || '').trim()
  return normalized === 'writing_commit_pdf_annotation_changes' || normalized === 'WritingCommitPdfAnnotationChanges'
}

function hasSuccessfulPdfAnnotationCommit(parts?: OpenCodeMessagePart[]) {
  if (!parts?.length) {
    return false
  }

  return [...parts].reverse().some((part) => {
    if (part.type !== 'tool' || !isPdfAnnotationCommitToolName(part.toolName) || part.status !== 'done') {
      return false
    }

    const output = parseJsonRecord(part.output)
    return output ? output.success !== false : true
  })
}

const getWritingFolderName = (filePath?: string | null) => {
  const normalizedPath = normalizeExternalPath(filePath)
  if (!normalizedPath) {
    return ''
  }
  return normalizedPath.split('/').pop() || normalizedPath
}

const flattenTreeNodes = (nodes: NotesTreeNode[]): NotesTreeNode[] =>
  nodes.flatMap((node) => [node, ...(node.children ? flattenTreeNodes(node.children) : [])])

function getTreePathDepth(filePath: string): number {
  return normalizeTreePath(filePath).split('/').filter(Boolean).length
}

function createShallowTreeNode(rootPath: string, entryPath: string, isDirectory: boolean): NotesTreeNode {
  const normalizedRoot = normalizeTreePath(rootPath)
  const normalizedEntryPath = normalizeTreePath(entryPath)
  const baseRoot = normalizedRoot === '/' ? '/' : normalizedRoot.replace(/\/$/, '')
  const relativePath =
    baseRoot === '/'
      ? normalizedEntryPath.replace(/^\//, '')
      : normalizedEntryPath.startsWith(`${baseRoot}/`)
        ? normalizedEntryPath.slice(baseRoot.length + 1)
        : normalizedEntryPath.startsWith(baseRoot)
          ? normalizedEntryPath.slice(baseRoot.length).replace(/^\//, '')
          : normalizedEntryPath.split('/').pop() || normalizedEntryPath
  const treePathSource = isDirectory ? relativePath : relativePath.replace(/\.[^/.]+$/, '')
  const timestamp = new Date().toISOString()

  return {
    id: normalizedEntryPath,
    name: normalizedEntryPath.split('/').pop() || normalizedEntryPath,
    type: isDirectory ? 'folder' : 'file',
    treePath: `/${treePathSource}`.replace(/\/+/g, '/'),
    externalPath: normalizedEntryPath,
    children: isDirectory ? [] : undefined,
    createdAt: timestamp,
    updatedAt: timestamp
  }
}

function sortTreeNodes(nodes: NotesTreeNode[]): NotesTreeNode[] {
  return [...nodes].sort((left, right) => {
    if (left.type !== right.type) {
      return left.type === 'folder' ? -1 : 1
    }
    return left.name.localeCompare(right.name, 'zh-CN')
  })
}

function replaceTreeChildren(nodes: NotesTreeNode[], targetPath: string, children: NotesTreeNode[]): NotesTreeNode[] {
  const normalizedTargetPath = normalizeTreePath(targetPath)
  return nodes.map((node) => {
    if (normalizeTreePath(node.externalPath) === normalizedTargetPath) {
      return { ...node, children: children.map((child) => ({ ...child })) }
    }
    if (!node.children?.length) {
      return node
    }
    return {
      ...node,
      children: replaceTreeChildren(node.children, normalizedTargetPath, children)
    }
  })
}

const findPreferredTexNode = (nodes: NotesTreeNode[], itemPath?: string | null) => {
  const normalizedItemPath = normalizeExternalPath(itemPath)
  const texNodes = flattenTreeNodes(nodes).filter((node) => {
    if (node.type !== 'file') {
      return false
    }

    if (getFileExtension(node.externalPath) !== 'tex') {
      return false
    }

    if (!normalizedItemPath) {
      return true
    }

    const normalizedPath = normalizeExternalPath(node.externalPath)
    return normalizedPath === normalizedItemPath || normalizedPath.startsWith(`${normalizedItemPath}/`)
  })

  if (texNodes.length === 0) {
    return null
  }

  if (normalizedItemPath) {
    const mainTexPath = normalizeExternalPath(`${normalizedItemPath}/main.tex`)
    const exactMainNode = texNodes.find((node) => normalizeExternalPath(node.externalPath) === mainTexPath)
    if (exactMainNode) {
      return exactMainNode
    }
  }

  return texNodes.find((node) => node.name.toLowerCase() === 'main') || texNodes[0]
}

const getWritingItemTypeFromFolderName = (folderName: string): WritingItem['itemType'] | null => {
  const normalizedName = folderName.trim().toLowerCase()
  for (const itemType of WRITING_ITEM_TYPES) {
    if (normalizedName === itemType || normalizedName.startsWith(`${itemType}_`)) {
      return itemType
    }
  }
  if (normalizedName === 'cover-letter' || normalizedName.startsWith('cover-letter_')) {
    return 'cover_letter'
  }
  return null
}

const WritingPage: FC = () => {
  const { id } = useParams<{ id: string }>()
  const projectId = id ?? ''
  const { project, loading: projectLoading } = useProject(id)
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const imageModeEnabled = useAppSelector((state) => state.datahubAi.imageModeEnabled)
  const imageModeSettings = useAppSelector((state) => state.datahubAi.imageModeSettings)
  const imageModel = useAppSelector((state) => state.llm.imageModel)
  const isLoggedIn = useAppSelector((state) => state.auth.isLoggedIn)
  const navigate = useNavigate()
  const location = useLocation()
  const isRouteActive = useRouteActivity()
  const isRouteActiveRef = useRef(isRouteActive)
  isRouteActiveRef.current = isRouteActive

  useTour({
    tourId: 'writing',
    steps: getWritingTourSteps(t),
    autoStart: true,
    projectIntro: true,
    delay: 1000
  })

  // Writing items from database
  const writingItems = useLiveQuery(
    () => (id ? db.writing_items.where('projectId').equals(id).sortBy('orderIndex') : []),
    [id]
  )
  const primarySetting = useLiveQuery(() => (id ? db.settings.get(getPrimaryWritingKey(id)) : undefined), [id])
  const primaryItemId = (primarySetting?.value as string | undefined) || null
  const [activeItemId, setActiveItemId] = useState<string | null>(null)

  // File tree state
  const [fileTree, setFileTree] = useState<NotesTreeNode[]>([])
  const [expandedKeys, setExpandedKeys] = useState<string[]>([])
  const [showWorkspaceSearch, setShowWorkspaceSearch] = useState(false)
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [selectedPaths, setSelectedPaths] = useState<string[]>([])
  const [selectionAnchorPath, setSelectionAnchorPath] = useState<string | null>(null)
  const [autoRevealPath, setAutoRevealPath] = useState<string | null>(null)
  const expandedKeysRef = useRef<string[]>([])
  const fileTreeRequestRef = useRef(0)

  // Multi-tab editor state
  const [openFiles, setOpenFiles] = useState<OpenFile[]>([])
  const [activeFileId, setActiveFileId] = useState<string | null>(null)
  const [openingFilePath, setOpeningFilePath] = useState<string | null>(null)
  const [docxContext, setDocxContext] = useState<WordDocxWorkbenchContext | null>(null)

  const [pdfUrl, setPdfUrl] = useState<string | null>(null)
  const [previewSource, setPreviewSource] = useState<'tex' | 'pdf' | null>(null)
  const [compiling, setCompiling] = useState(false)
  const [compileLog, setCompileLog] = useState<string>('')
  const [showLog, setShowLog] = useState(false)
  const compileLogRef = useRef<HTMLPreElement>(null)
  const [writingItemsScanReady, setWritingItemsScanReady] = useState(false)
  const [writingBootstrapReady, setWritingBootstrapReady] = useState(false)
  const [initialWritingPresence, setInitialWritingPresence] = useState<'loading' | 'empty' | 'hasItems'>('loading')
  const [isFileTreeReady, setIsFileTreeReady] = useState(false)
  const [hasShownInitialWritingContent, setHasShownInitialWritingContent] = useState(false)

  const findCompiledPdfForTex = useCallback(async (texPath: string) => {
    if (getFileExtension(texPath) !== 'tex') {
      return null
    }
    const dirPath = texPath.replace(/[/][^/]+$/, '')
    const candidatePdfPath = replaceFileExtension(texPath, '.pdf')
    const candidatePdfName = candidatePdfPath.split(/[/]/).pop() || 'pdf'
    try {
      const entries = await window.api.file.listDirectory(dirPath, {
        recursive: false,
        maxDepth: 1,
        includeHidden: true,
        includeFiles: true,
        includeDirectories: false,
        maxEntries: 2000,
        searchPattern: candidatePdfName
      })
      return (
        entries.find((entryPath) => normalizeExternalPath(entryPath) == normalizeExternalPath(candidatePdfPath)) || null
      )
    } catch {
      return null
    }
  }, [])

  const showExistingPdfPreviewForTex = useCallback(
    async (texPath: string) => {
      const existingPdfPath = await findCompiledPdfForTex(texPath)
      if (!existingPdfPath) {
        return false
      }
      setPdfUrl(buildPreviewFileUrl(existingPdfPath))
      setPreviewSource('tex')
      setShowPdfPreview(true)
      return true
    },
    [findCompiledPdfForTex]
  )
  const [messageApi, contextHolder] = message.useMessage()
  const { modal } = AntdApp.useApp()
  const hasShownEntryTexSetupModalRef = useRef(false)
  const platform = window.electron?.process?.platform
  const installTargetName = platform === 'darwin' ? 'BasicTeX' : 'MiKTeX'
  const xelatexExecutableLabel = platform === 'win32' ? 'xelatex.exe' : 'xelatex'

  const detectLocalTexAvailable = useCallback(async () => {
    try {
      const dist = await window.api.latex.detect()
      return !!dist
    } catch {
      return false
    }
  }, [])

  const startAiTexSetup = useCallback(
    (onSuccess?: () => void) => {
      modal.confirm({
        rootClassName: TEX_INSTALL_CONFIRM_ROOT_CLASS,
        title: t('writing.texInstall.confirmTitle', '一键安装并配置 {{name}}', { name: installTargetName }),
        content: t(
          'writing.texInstall.confirmContent',
          '安装过程中可能仍需要你点击安装向导、授权系统弹窗，或完成少量人工步骤。如果安装完成后 AI 还没有自动拿到路径，请把 {{label}} 的完整路径发给 AI，AI 会继续把 EasyIdea 的 TeX 编译器配置到该路径。确认后将唤起科研Claw小窗并继续处理。',
          { label: xelatexExecutableLabel }
        ),
        okText: t('common.confirm', '确定'),
        cancelText: t('common.cancel', '取消'),
        onOk: async () => {
          await window.api.researchClaw.showDialogWindow()
          const started = await startResearchClawLatexInstallTask('writing')
          if (started) {
            onSuccess?.()
            return
          }

          modal.error({
            title: t('writing.texInstall.startFailedTitle', '启动失败'),
            content: t('writing.texInstall.startFailedContent', '未能启动科研Claw安装会话，请稍后重试。')
          })
        }
      })
    },
    [installTargetName, modal, xelatexExecutableLabel]
  )

  const openTexSetupModal = useCallback(
    (options?: { allowIgnore?: boolean }) => {
      const allowIgnore = options?.allowIgnore ?? false
      let texSetupModal: { destroy: () => void } | null = null
      let afterCloseAction: (() => void) | null = null
      const closeModal = () => texSetupModal?.destroy()

      texSetupModal = modal.info({
        title: t('writing.texSetupTitle', '未检测到 TeX 编译器'),
        rootClassName: TEX_SETUP_MODAL_ROOT_CLASS,
        width: 560,
        okText: t('common.confirm', '知道了'),
        okButtonProps: allowIgnore ? { style: { display: 'none' } } : undefined,
        closable: allowIgnore,
        maskClosable: allowIgnore,
        afterClose: () => afterCloseAction?.(),
        content: (
          <div className="tex-setup-modal-content">
            <div className="tex-setup-modal-intro">
              {t('writing.texSetupIntro', '选择一种配置方式，推荐先让 AI 自动安装并配置。')}
            </div>
            <div className="tex-setup-modal-actions">
              <div className="tex-setup-modal-card tex-setup-modal-card-primary">
                <div className="tex-setup-modal-card-head">
                  <div className="tex-setup-modal-card-icon">
                    <Sparkle size={18} weight="fill" />
                  </div>
                  <div className="tex-setup-modal-card-meta">
                    <div className="tex-setup-modal-card-title">
                      {t('writing.texSetupRecommendedTitle', '推荐给新用户')}
                    </div>
                    <div className="tex-setup-modal-card-description">
                      {t(
                        'writing.texSetupRecommendedDescription',
                        '让 AI 帮你下载安装适合当前系统的 TeX 发行版，并继续配置 xelatex。'
                      )}
                    </div>
                  </div>
                </div>
                <Button type="primary" block onClick={() => startAiTexSetup(closeModal)}>
                  {t('writing.texAiSetup', 'AI 一键安装')}
                </Button>
              </div>
              <div className="tex-setup-modal-card">
                <div className="tex-setup-modal-card-head">
                  <div className="tex-setup-modal-card-icon tex-setup-modal-card-icon-secondary">
                    <FileCode size={18} />
                  </div>
                  <div className="tex-setup-modal-card-meta">
                    <div className="tex-setup-modal-card-title">
                      {t('writing.texSetupManualTitle', '已经安装 TeX？')}
                    </div>
                    <div className="tex-setup-modal-card-description">
                      {t('writing.texSetupManualDescription', '打开设置页，手动选择 xelatex 可执行文件。')}
                    </div>
                  </div>
                </div>
                <Button
                  block
                  onClick={() => {
                    afterCloseAction = () => navigate('/settings/tex')
                    closeModal()
                  }}>
                  {t('writing.texManualSetup', '去设置页手动设置')}
                </Button>
              </div>
            </div>
            <div className="tex-setup-modal-note">
              {t(
                'writing.texSetupPathHint',
                '如果你已经在外部安装完成，也可以直接把 xelatex 可执行文件的完整路径发给 AI。'
              )}
            </div>
            {allowIgnore ? (
              <div className="tex-setup-modal-ignore">
                <Button type="text" onClick={closeModal}>
                  {t('common.ignore', '忽略')}
                </Button>
              </div>
            ) : null}
          </div>
        )
      })
    },
    [modal, navigate, startAiTexSetup, t]
  )

  // Auto-scroll compile log to bottom when new content arrives
  useEffect(() => {
    if (compileLogRef.current) {
      compileLogRef.current.scrollTop = compileLogRef.current.scrollHeight
    }
  }, [compileLog])

  useEffect(() => {
    setInitialWritingPresence(id ? 'loading' : 'empty')
    setIsFileTreeReady(false)
    setHasShownInitialWritingContent(false)
    hasShownEntryTexSetupModalRef.current = false
  }, [id])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const preload = () => {
      void preloadWordDocxWorkbench().catch((error) => {
        logger.warn('Failed to preload Word DOCX workbench chunk', {
          error: error instanceof Error ? error.message : String(error)
        })
      })
    }
    const requestIdle =
      typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback.bind(window) : null
    const cancelIdle = typeof window.cancelIdleCallback === 'function' ? window.cancelIdleCallback.bind(window) : null
    if (requestIdle) {
      const idleId = requestIdle(preload, { timeout: 2000 })
      return () => cancelIdle?.(idleId)
    }
    const timeoutId = window.setTimeout(preload, 1200)
    return () => window.clearTimeout(timeoutId)
  }, [])

  // Get active file
  const activeFile = openFiles.find((f) => f.id === activeFileId) || null
  const activeFileRef = useRef<OpenFile | null>(activeFile)
  activeFileRef.current = activeFile
  const activeFileIsEipaper = isEIPaperPath(activeFile?.path)
  const activeFileIsDocx = getFileExtension(activeFile?.path || '') === 'docx'
  const activeFileIsImage = activeFile?.kind === 'image'
  const activeFileIsTex = getFileExtension(activeFile?.path || '') === 'tex'
  const activeFileIsDocxRef = useRef(activeFileIsDocx)
  activeFileIsDocxRef.current = activeFileIsDocx
  const isImageModelReady = EasyIdeaAiService.isImageGenerationReady(imageModel)
  const isManagedImageModel = EasyIdeaAiService.isManagedImageModel(imageModel)
  const effectiveImageModeEnabled = imageModeEnabled && isImageModelReady && (!isManagedImageModel || isLoggedIn)
  const writingImageModeContextPrompt = useMemo(() => {
    if (!effectiveImageModeEnabled) return ''

    return buildDatahubImageAssistantContextPrompt({
      currentFileName: activeFile?.name,
      currentFilePath: activeFile?.path,
      moduleLabel: '一秒写作',
      projectName: project?.name,
      settings: imageModeSettings,
      surfaceLabel: '一秒写作通用 AI 助手'
    })
  }, [activeFile?.name, activeFile?.path, effectiveImageModeEnabled, imageModeSettings, project?.name])
  const writingDefaultSelectedSkills = useMemo<SelectedSkillReference[] | undefined>(() => {
    const skills = [
      ...(activeFileIsDocx ? [DOCX_DEFAULT_CHAT_SKILL] : []),
      ...(effectiveImageModeEnabled ? [DATAHUB_IMAGE_WORKFLOW_SKILL] : [])
    ]
    return skills.length > 0 ? skills : undefined
  }, [activeFileIsDocx, effectiveImageModeEnabled])
  const writingContextPromptBuilder = useMemo<(() => string) | undefined>(() => {
    // 用户当前正在编辑的文件就是操作目标，必须优先于 writing_get_items 的 mainTexPath。
    // 否则 AI 容易因为技能里"写 main.tex"的默认表述，去改模板默认主文档 main.tex，而无视
    // 用户正打开的文件（例如 centroformer_paper.tex）。仅对 .docx/.eipaper 以外的可编辑文件注入
    // （docx 走 docxContext、eipaper 走下面的转换提示；图片模式另有上下文）。
    const currentFileTargetPrompt =
      !activeFileIsDocx && !activeFileIsEipaper && activeFile?.path
        ? [
            `【当前文件】用户此刻正在一秒写作编辑器里打开/编辑的文件是：${activeFile.path}（文件名：${activeFile.name || ''}）。`,
            '除非用户明确要求改别的文件，本轮所有写作、修改、润色、加图加公式、保存、编译都必须以这个【当前文件】为操作目标，',
            '优先级高于 writing_get_items 返回的 mainTexPath。',
            '不要因为 main.tex 是模板默认主文档就去读写 main.tex 而忽略用户正在编辑的当前文件；',
            '如确需改动当前文件以外的文件，先向用户确认。'
          ].join('')
        : ''
    // LaTeX 配图规则：避免 AI「声称画了图」却只插入指向不存在 PDF 的 \includegraphics，导致编译找不到文件、图是空的。
    const latexFigureRule =
      !activeFileIsDocx && !activeFileIsEipaper && activeFile?.path
        ? [
            '【配图规则】为论文添加图（架构图/流程图/示意图/数据图）时：',
            '1) 默认用自包含的 TikZ / pgfplots 直接在 LaTeX 里画——编译即出图，不依赖任何外部图片文件；',
            '2) 只有当目标图片文件确实已存在于文稿目录时，才用 \\includegraphics 引用它；',
            '3) 绝不 \\includegraphics 一个你没有实际生成、目录里也不存在的图片文件（那会导致编译报 file not found、图是空的）；',
            '4) 如确需外部位图而你无法生成，请如实告诉用户「需要你自行提供 xxx 图」，不要假装已画好；',
            effectiveImageModeEnabled
              ? '5) 当前已开启「AI生图」模式，可用数据中心/图表的生图工作流先生成真实图片，再用 \\includegraphics 引用其在文稿目录中的路径。'
              : '5) 如需 AI 生成真实位图/图表，可提示用户在聊天框开启「AI生图」模式（数据中心图表生图工作流），再生成图片后引用。',
            '【TikZ 排版（关键，尤其双栏模板）】图经常超出栏宽、压字、跨栏错乱，必须遵守：',
            'a) 单栏图：用 figure（[t] 或 [!htbp]）放在一栏内，并把整个 tikzpicture 用 \\resizebox{\\columnwidth}{!}{ ... } 或 \\resizebox{0.95\\columnwidth}{!}{ ... } 包起来，强制不超过栏宽；',
            'b) 需要更大画幅的图：改用跨双栏的 figure*（同样可配 \\resizebox{\\textwidth}{!}{...}），并放页顶（[t]），不要硬塞进单栏；',
            'c) 始终 \\centering；节点文字用 \\footnotesize/\\scriptsize，节点间距（node distance）取小值，避免节点互相重叠或顶出边界；',
            'd) 不要用会超过栏宽的绝对坐标/巨大 minimum width；优先相对布局（positioning 库、左右 of=）。',
            '加图后调用 writing_compile_latex 自检；若报图片缺失（file not found）改用 TikZ；若图超出版心/压到正文/跨栏错乱，就用 \\resizebox 收进 \\columnwidth 或改成 figure*，不要把排版错乱当完成。'
          ].join('\n')
        : ''
    const contextParts = [
      currentFileTargetPrompt,
      latexFigureRule,
      activeFileIsDocx ? docxContext?.contextPrompt : '',
      activeFileIsEipaper
        ? '当前打开的是 legacy .eipaper 文件。请先引导用户转换为 DOCX，再使用 writing_docx_* 工具；不要继续使用 EIPaper 工具改写正文。'
        : '',
      writingImageModeContextPrompt
    ].filter(Boolean)
    return contextParts.length > 0 ? () => contextParts.join('\n\n') : undefined
  }, [
    activeFile?.name,
    activeFile?.path,
    activeFileIsDocx,
    activeFileIsEipaper,
    docxContext?.contextPrompt,
    effectiveImageModeEnabled,
    writingImageModeContextPrompt
  ])

  useEffect(() => {
    if (!activeFileIsDocx) {
      setDocxContext(null)
    }
  }, [activeFileIsDocx])

  const scrollEditorToLineWhenReady = useCallback((line: number, expectedContent?: string) => {
    const normalizedExpected = expectedContent === undefined ? undefined : normalizeLineEndings(expectedContent)

    const attemptScroll = (attempt: number) => {
      const editorContent = editorRef.current?.getValue?.()
      const normalizedEditorContent = editorContent === undefined ? undefined : normalizeLineEndings(editorContent)
      const editorReady =
        normalizedExpected === undefined || normalizedEditorContent === normalizedExpected || attempt >= 16

      if (editorReady) {
        editorRef.current?.scrollToLine?.(line, { highlight: true })
        return
      }

      window.setTimeout(() => attemptScroll(attempt + 1), 50)
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => attemptScroll(0))
    })
  }, [])

  useEffect(() => {
    const locateRequest = pendingEditorLocateRef.current
    if (!locateRequest || !activeFile?.path) {
      return
    }

    if (normalizeExternalPath(activeFile.path) !== normalizeExternalPath(locateRequest.filePath)) {
      return
    }

    pendingEditorLocateRef.current = null

    const line = locateRequest.line
    scrollEditorToLineWhenReady(line, locateRequest.expectedContent)
  }, [activeFile?.path, scrollEditorToLineWhenReady])

  useShortcut(
    'project_editor_search',
    () => {
      if (!activeFile) {
        return
      }

      const activeElement = document.activeElement as HTMLElement | null
      const isInsideCodeMirror = Boolean(activeElement?.closest('.cm-editor'))
      const isPlainInput =
        activeElement instanceof HTMLInputElement ||
        activeElement instanceof HTMLTextAreaElement ||
        activeElement instanceof HTMLSelectElement ||
        activeElement?.isContentEditable

      if (isPlainInput && !isInsideCodeMirror) {
        return
      }

      editorRef.current?.openSearch?.()
    },
    {
      enableOnFormTags: true,
      enabled: !!activeFile,
      description: 'project_editor_search'
    }
  )

  const activeItemIdRef = useRef(activeItemId)
  activeItemIdRef.current = activeItemId

  const queueWorkspaceFocusRequest = useCallback(
    (incomingRequest: WritingWorkspaceFocusRequest | null) => {
      if (!incomingRequest || incomingRequest.projectId !== id) return
      // files opened from outside must not switch items under open tabs (that closes them, unsaved
      // Word edits included)
      const request: WritingWorkspaceFocusRequest = incomingRequest.preferCurrentItem
        ? {
            ...incomingRequest,
            itemId: resolveWritingFocusItemId(
              incomingRequest.itemId,
              incomingRequest.filePath,
              {
                activeItemId: activeItemIdRef.current,
                openFilePaths: openFilesRef.current.map((file) => file.path)
              },
              isWin
            )
          }
        : incomingRequest
      pendingWorkspaceFocusRef.current = request
      setWorkspaceFocusRequestVersion((value) => value + 1)
      if (request.itemId) {
        setActiveItemId((currentItemId) => (currentItemId === request.itemId ? currentItemId : request.itemId))
      }
      if (request.showPdfPreview) {
        setShowPdfPreview(true)
      }
      if (request.showCompileLog) {
        setShowLog(true)
      }
    },
    [id]
  )

  // AI chat state
  const [showChat, setShowChat] = useState(true)
  const [chatLoading, setChatLoading] = useState(false)
  const [chatCollapsed, setChatCollapsed] = useState(false)
  const [chatPanelWidth, setChatPanelWidth] = useState(WRITING_CHAT_PANEL_DEFAULT_WIDTH)
  const [chatMode, setChatMode] = useState<ChatMode>('vibe')
  const chatPanelRef = useRef<ModuleChatPanelHandle>(null)
  const activeChatSessionIdRef = useRef<string | null>(null)
  const expandChatPanel = useCallback(() => {
    setShowChat(true)
    setChatPanelWidth((width) => Math.max(width || WRITING_CHAT_PANEL_DEFAULT_WIDTH, WRITING_CHAT_PANEL_MIN_WIDTH))
    setChatCollapsed(false)
  }, [])
  const { queueInternalTask: queueInternalModuleTask, queueSend: queueModuleChatSend } = useDeferredModuleChatSend({
    chatPanelRef,
    onModeChange: setChatMode,
    onShowChat: expandChatPanel,
    ready: Boolean(id && showChat && !chatCollapsed)
  })
  const editorRef = useRef<CodeEditorHandles>(null)
  const documentStoreRef = useRef(new ProjectDocumentStore())
  const [latexRewriteDialog, setLatexRewriteDialog] = useState<LatexRewriteDialogState>({ open: false })
  const [latexRewriteMode, setLatexRewriteMode] = useState<WritingRewriteMode>('medium')
  const [latexRewriteKinds, setLatexRewriteKinds] = useState<WritingRewriteKind[]>(['plagiarism', 'ai_rate'])
  const [latexRewriteNotes, setLatexRewriteNotes] = useState('')
  const fileTreePanelRef = useRef<HTMLDivElement | null>(null)
  const pendingWorkspaceFocusRef = useRef<WritingWorkspaceFocusRequest | null>(null)
  const pendingEditorLocateRef = useRef<{ expectedContent?: string; filePath: string; line: number } | null>(null)
  const lastPdfSyncRef = useRef<{ filePath: string; line: number } | null>(null)
  const autoOpenedItemIdsRef = useRef<Set<string>>(new Set())
  const pendingPdfAnnotationApplyRef = useRef<PdfAnnotationApplyContext | null>(null)
  const lastRouteFocusRequestRef = useRef<string | null>(null)
  const [workspaceFocusRequestVersion, setWorkspaceFocusRequestVersion] = useState(0)
  const { dialogNode: pasteConflictDialog, chooseConflictStrategy } = usePasteConflictDialog(t)

  const applySingleTreeSelection = useCallback((path: string | null) => {
    setSelectedPath(path)
    setSelectedPaths(path ? [path] : [])
    setSelectionAnchorPath(path)
  }, [])

  useEffect(() => {
    const unsubscribe = WritingWorkspaceFocusService.subscribe((request) => {
      queueWorkspaceFocusRequest(request)
    })

    const pendingRequest = WritingWorkspaceFocusService.consume(id)
    if (pendingRequest) {
      queueWorkspaceFocusRequest(pendingRequest)
    }

    return unsubscribe
  }, [id, queueWorkspaceFocusRequest])

  useEffect(() => {
    if (!id || writingItems === undefined) {
      return
    }

    const params = new URLSearchParams(location.search)
    const itemId = params.get('itemId') || ''
    const filePath = params.get('filePath')
    const pdfPath = params.get('pdfPath')
    if (!itemId || (!filePath && !pdfPath)) {
      return
    }

    if (!writingItems.some((item) => item.id === itemId)) {
      return
    }

    const requestKey = `${id}:${itemId}:${filePath || ''}:${pdfPath || ''}`
    if (lastRouteFocusRequestRef.current === requestKey) {
      return
    }

    lastRouteFocusRequestRef.current = requestKey
    queueWorkspaceFocusRequest({
      projectId: id,
      itemId,
      filePath,
      pdfPath,
      showPdfPreview: Boolean(pdfPath),
      focusMainWindow: true
    })
  }, [id, location.search, queueWorkspaceFocusRequest, writingItems])

  // Modal states
  const [newItemOpen, setNewItemOpen] = useState(false)
  const [templateSwitchDialog, setTemplateSwitchDialog] = useState<TemplateSwitchDialogState>({ open: false })
  const [showPdfPreview, setShowPdfPreview] = useState(true)
  const [newFileOpen, setNewFileOpen] = useState(false)
  const [newFileName, setNewFileName] = useState('')
  const [newFileIsFolder, setNewFileIsFolder] = useState(false)
  const [newWordOpen, setNewWordOpen] = useState(false)
  const [newWordFileName, setNewWordFileName] = useState('')
  const [form] = Form.useForm()
  const [templateSwitchForm] = Form.useForm()

  useEffect(() => {
    if (
      !id ||
      !writingBootstrapReady ||
      !writingItemsScanReady ||
      initialWritingPresence === 'loading' ||
      newItemOpen ||
      hasShownEntryTexSetupModalRef.current
    ) {
      return
    }

    let cancelled = false
    void detectLocalTexAvailable().then((available) => {
      if (cancelled || available) {
        return
      }

      hasShownEntryTexSetupModalRef.current = true
      openTexSetupModal({ allowIgnore: true })
    })

    return () => {
      cancelled = true
    }
  }, [
    detectLocalTexAvailable,
    id,
    initialWritingPresence,
    newItemOpen,
    openTexSetupModal,
    writingBootstrapReady,
    writingItemsScanReady
  ])

  // Scanned LaTeX templates from TeX distribution
  const [scannedTemplates, setScannedTemplates] = useState<LatexTemplateOption[]>([])
  const [scanningTemplates, setScanningTemplates] = useState(false)

  // Load scanned templates on mount
  const loadAvailableTemplates = useCallback(async () => {
    setScanningTemplates(true)
    try {
      const templates = await window.api.latex.scanTemplates(project?.dataPath)
      setScannedTemplates((templates || []) as LatexTemplateOption[])
    } catch {
      setScannedTemplates([])
    } finally {
      setScanningTemplates(false)
    }
  }, [project?.dataPath])

  useEffect(() => {
    let cancelled = false
    const loadTemplates = async () => {
      try {
        const templates = await window.api.latex.scanTemplates(project?.dataPath)
        if (!cancelled) setScannedTemplates((templates || []) as LatexTemplateOption[])
      } catch {
        if (!cancelled) setScannedTemplates([])
      } finally {
        if (!cancelled) setScanningTemplates(false)
      }
    }
    setScanningTemplates(true)
    loadTemplates()
    return () => {
      cancelled = true
    }
  }, [project?.dataPath])

  // Set first writing item as active if none selected
  useEffect(() => {
    if (writingItems && writingItems.length > 0 && !activeItemId) {
      setActiveItemId(writingItems[0].id)
    }
  }, [writingItems, activeItemId])

  useEffect(() => {
    if (initialWritingPresence === 'loading' && Array.isArray(writingItems) && writingItems.length > 0) {
      setInitialWritingPresence('hasItems')
    }
  }, [initialWritingPresence, writingItems])

  // Auto-open new document modal when no writing items exist
  useEffect(() => {
    if (writingBootstrapReady && writingItemsScanReady && writingItems && writingItems.length === 0) {
      setNewItemOpen(true)
    }
  }, [writingBootstrapReady, writingItems, writingItemsScanReady])

  useEffect(() => {
    if (!id || !writingItems || writingItems.length === 0) return
    const hasPrimary = primaryItemId && writingItems.some((item) => item.id === primaryItemId)
    if (hasPrimary) return
    const defaultItem = writingItems.find((item) => item.itemType === 'main') || writingItems[0]
    if (defaultItem) {
      db.settings.put({ id: getPrimaryWritingKey(id), value: defaultItem.id })
    }
  }, [id, writingItems, primaryItemId])

  useEffect(() => {
    if (!id || !project?.dataPath || writingItems === undefined) {
      return
    }

    let cancelled = false
    let detectedItemCount = writingItems.length
    setWritingItemsScanReady(false)
    setWritingBootstrapReady(false)

    const syncWritingItemsFromDisk = async () => {
      try {
        await ensureProjectMainWritingItem(project).catch(() => undefined)
        const papersPath = `${project.dataPath}/papers`
        const nodes = await window.api.file.getDirectoryStructureAll(papersPath)
        if (cancelled) {
          return
        }

        const folderPaths = (nodes || [])
          .filter((node) => node.type === 'folder')
          .map((node) => normalizeExternalPath(node.externalPath))
          .filter(Boolean)

        const existingPaths = new Set(writingItems.map((item) => normalizeExternalPath(item.filePath)))
        const maxOrderIndex = writingItems.reduce((maxValue, item) => Math.max(maxValue, item.orderIndex || 0), 0)

        const missingItems = folderPaths
          .map((folderPath) => {
            if (existingPaths.has(folderPath)) {
              return null
            }
            const folderName = getWritingFolderName(folderPath)
            const itemType = getWritingItemTypeFromFolderName(folderName)
            if (!itemType) {
              return null
            }
            return { folderPath, itemType }
          })
          .filter(Boolean)
          .sort((left, right) =>
            left.folderPath.localeCompare(right.folderPath, undefined, { numeric: true, sensitivity: 'base' })
          ) as Array<{
          folderPath: string
          itemType: WritingItem['itemType']
        }>

        detectedItemCount = writingItems.length + missingItems.length

        if (missingItems.length > 0) {
          await db.writing_items.bulkAdd(
            missingItems.map((item, index) => ({
              id: uuid(),
              projectId: id,
              itemType: item.itemType,
              templateId: 'plain',
              filePath: item.folderPath,
              orderIndex: maxOrderIndex + index + 1
            }))
          )
        }
      } catch {
        // ignore disk sync failures here
      } finally {
        if (!cancelled) {
          setInitialWritingPresence(detectedItemCount > 0 ? 'hasItems' : 'empty')
          setWritingItemsScanReady(true)
          setWritingBootstrapReady(true)
        }
      }
    }

    void syncWritingItemsFromDisk()

    return () => {
      cancelled = true
    }
  }, [id, project, writingItems])

  // Get active writing item
  const activeItem = writingItems?.find((item) => item.id === activeItemId)
  const activeItemPath = activeItem?.filePath || null
  // 文件浏览器作用域：'module' = 仅当前写作条目目录，'project' = 整个项目根（类似 Android Studio 的 Project 视图）
  const [explorerScope, setExplorerScope] = useState<'module' | 'project'>('module')
  const handleChangeExplorerScope = useCallback((scope: 'module' | 'project') => {
    setExplorerScope(scope)
  }, [])

  // 仅在切换到另一个项目时重置作用域；依赖 location.pathname 会让同项目内任何路由变化
  // （打开文件联动、快捷导航等）把"完整工程"悄悄重置回模块视图，造成文件树突然折叠
  useEffect(() => {
    setExplorerScope('module')
  }, [id])
  // 项目作用域下把文件树根指向项目根，否则指向当前写作条目目录
  const explorerRoot = explorerScope === 'project' && project?.dataPath ? project.dataPath : activeItemPath
  // IntelliJ 式文件树 git 状态着色（文件树重载或 git 操作后刷新）
  const [gitStatusTick, setGitStatusTick] = useState(0)
  const gitStatusRefreshKey = useMemo(() => ({ fileTree, gitStatusTick }), [fileTree, gitStatusTick])
  const gitFileStatusMap = useGitFileStatuses(project?.dataPath, gitStatusRefreshKey)
  const handleGetGitStatus = useCallback(
    (path: string) => resolveGitFileStatus(gitFileStatusMap, path),
    [gitFileStatusMap]
  )
  const bumpGitStatus = useCallback(() => setGitStatusTick((value) => value + 1), [])
  const writingWorkspaceKey = `writing:${id || ''}:${activeItemId || 'none'}:${normalizeExternalPath(activeItemPath)}`
  const activeItemType = activeItem?.itemType || null
  const activeItemConfig = activeItem ? ITEM_TYPE_CONFIG[activeItem.itemType] : null
  const activeItemLabel =
    activeItem && activeItemConfig ? t(`writing.${activeItem.itemType}`, activeItemConfig.label) : ''
  const flattenedTreeData = flattenTreeNodes(fileTree)
  const preferredTexNode = findPreferredTexNode(fileTree, activeItemPath)
  const preferredTexPath = preferredTexNode?.externalPath || null
  const currentPdfAnnotationPath = pdfUrl ? previewFileUrlToPath(pdfUrl) : null
  const currentPdfAnnotations = filterPdfAnnotationsByPath(
    parsePdfAnnotationsJson(activeItem?.pdfAnnotationsJson),
    currentPdfAnnotationPath
  )
  const currentPdfAiChanges = filterPdfAiChangesByPath(
    parsePdfAiChangesJson(activeItem?.pdfAiChangesJson),
    currentPdfAnnotationPath
  )
  const preferredTexName = preferredTexNode ? getFileName(preferredTexNode) : ''
  const currentWritingSourcePath = activeFile?.path || preferredTexPath
  const currentWritingSourceName = currentWritingSourcePath?.split(/[\\/]/).pop() || ''
  const currentWritingEntityLabel = activeItemLabel
    ? currentWritingSourceName && currentWritingSourceName !== activeItemLabel
      ? `${activeItemLabel} / ${currentWritingSourceName}`
      : activeItemLabel
    : currentWritingSourceName
  const { builtinTemplates, customTemplates, texDistributionTemplates } = splitLatexTemplateGroups(scannedTemplates)
  const latexTemplateSelectOptions = [
    {
      label: t('writing.builtinTemplates', '内置模板'),
      options: builtinTemplates
    },
    ...(customTemplates.length > 0
      ? [
          {
            label: t('writing.customTemplates', '项目自定义模板'),
            options: customTemplates
          }
        ]
      : []),
    ...(texDistributionTemplates.length > 0
      ? [
          {
            label: t('writing.texDistTemplates', 'TeX 发行版模板'),
            options: texDistributionTemplates
          }
        ]
      : [])
  ]
  const preferredPdfPath = preferredTexPath
    ? flattenedTreeData.find(
        (node) =>
          node.type === 'file' &&
          normalizeExternalPath(node.externalPath) ===
            normalizeExternalPath(replaceFileExtension(preferredTexPath, '.pdf'))
      )?.externalPath || null
    : null
  const isPrimaryWritingItem = Boolean(
    activeItem && (activeItem.id === primaryItemId || activeItem.itemType === 'main')
  )
  const currentPreviewPath = selectedPath || activeFile?.path || ''
  const currentPreviewExt = currentPreviewPath ? getFileExtension(currentPreviewPath) : ''
  const canShowPdfPreview = currentPreviewExt === 'tex' || currentPreviewExt === 'pdf'
  const isPdfPanelVisible = showPdfPreview && canShowPdfPreview
  const isChatPanelVisible = Boolean(id && (showChat || chatCollapsed))

  useEffect(() => {
    if (!isRouteActive) {
      return
    }

    let disposed = false

    void resolveResearchClawStayContext(location.pathname)
      .then((baseContext) => {
        if (disposed) {
          return
        }

        const nextContext = currentWritingEntityLabel
          ? applyStayContextEntity(baseContext, {
              entityType: currentWritingSourceName
                ? activeFileIsDocx
                  ? 'writing-docx-live-file'
                  : 'writing-file'
                : 'writing-item',
              entityId: currentWritingSourcePath || activeItem?.id || null,
              entityLabel: currentWritingEntityLabel
            })
          : baseContext
        const promptContextParts = [nextContext.promptContext]
        if (activeFileIsDocx && currentWritingSourcePath) {
          const openDocxSessions = listDocxEditorSessions().map((session) => session.filePath)
          promptContextParts.push(
            [
              '当前写作文件是正在 EasyIdea DOCX Workbench 中打开的 live DOCX：',
              `- 文件名：${currentWritingSourceName || 'DOCX'}`,
              `- 文件路径：${currentWritingSourcePath}`,
              `- 当前已打开的 live DOCX：${openDocxSessions.join('；') || currentWritingSourcePath}`,
              '- 如果用户要求修改、润色、扩写、精简、降重、降 AI 率、替换或插入图片，必须先使用 easyidea-domain_writing_docx_get_live_sessions 或 easyidea-domain_writing_docx_get_context / easyidea-domain_writing_docx_get_structure 判断 live session，再使用 easyidea-domain_writing_docx_* live 工具写回。',
              '- 不要把这个 .docx 当作普通二进制文件读取；不要使用 file_read、file_replace、office_docx_replace_text、终端解包/重包或直接覆盖当前打开的 DOCX。',
              '- 如果目标 DOCX 不在 live sessions 中，才可按普通未打开 Word 文件使用通用 DOCX / Word Skill。'
            ].join('\n')
          )
        }
        const nextPromptContext = promptContextParts.filter(Boolean).join('\n\n')

        dispatch(
          setWorkspaceContext({
            route: nextContext.route,
            moduleKey: nextContext.moduleKey,
            projectId: nextContext.projectId,
            projectLabel: nextContext.projectLabel,
            entityType: nextContext.entityType,
            entityId: nextContext.entityId,
            entityLabel: nextContext.entityLabel,
            label: nextContext.label,
            promptContext: nextPromptContext
          })
        )
        dispatch(
          setResearchClawTaskState({
            currentStayRoute: nextContext.route,
            currentStayLabel: nextContext.label,
            currentStayContext: nextPromptContext
          })
        )
      })
      .catch(() => undefined)

    return () => {
      disposed = true
    }
  }, [
    activeItem?.id,
    activeFileIsDocx,
    currentWritingEntityLabel,
    currentWritingSourceName,
    currentWritingSourcePath,
    dispatch,
    isRouteActive,
    location.pathname
  ])

  useEffect(() => {
    if (hasShownInitialWritingContent) {
      return
    }

    if (projectLoading || writingItems === undefined || initialWritingPresence === 'loading') {
      return
    }

    if (initialWritingPresence === 'hasItems') {
      if (activeItemId && activeItem && isFileTreeReady) {
        setHasShownInitialWritingContent(true)
      }
      return
    }

    setHasShownInitialWritingContent(true)
  }, [
    activeItem,
    activeItemId,
    hasShownInitialWritingContent,
    initialWritingPresence,
    isFileTreeReady,
    projectLoading,
    writingItems
  ])

  const loadDirectoryChildren = useCallback(async (rootPath: string, dirPath: string): Promise<NotesTreeNode[]> => {
    const entryPathsResult = await window.api.file.listDirectory(dirPath, {
      recursive: false,
      maxDepth: 1,
      includeHidden: true,
      includeFiles: true,
      includeDirectories: true,
      maxEntries: 10000,
      searchPattern: '.'
    })
    const entryPaths = Array.isArray(entryPathsResult)
      ? entryPathsResult.filter((entryPath): entryPath is string => typeof entryPath === 'string')
      : []
    const uniqueEntryPaths = Array.from(new Set(entryPaths.map((entryPath) => normalizeTreePath(entryPath)))).filter(
      (entryPath) => !LAZY_TREE_IGNORED_DIR_NAMES.has(getPathName(entryPath))
    )
    const settledEntries = await Promise.allSettled(
      uniqueEntryPaths.map(async (entryPath) => {
        const isDirectory = await window.api.file.isDirectory(entryPath)
        return createShallowTreeNode(rootPath, entryPath, isDirectory)
      })
    )

    return sortTreeNodes(settledEntries.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : [])))
  }, [])

  // Load file tree for active item lazily: root first, expanded folders on demand.
  const loadFileTree = useCallback(
    async (expandedPathsOverride?: string[]) => {
      if (!project?.dataPath || !activeItemType) {
        setFileTree([])
        setIsFileTreeReady(true)
        return
      }

      const requestId = ++fileTreeRequestRef.current
      setIsFileTreeReady(false)
      try {
        const itemPath =
          (explorerScope === 'project' && project.dataPath ? project.dataPath : activeItemPath) ||
          `${project.dataPath}/papers/${activeItemType}`
        let nodes = await loadDirectoryChildren(itemPath, itemPath)
        const normalizedItemPath = normalizeTreePath(itemPath)
        const expandedFolderPaths = Array.from(
          new Set((expandedPathsOverride || expandedKeysRef.current).map((entryPath) => normalizeTreePath(entryPath)))
        )
          .filter((folderPath) => {
            if (!normalizedItemPath) {
              return false
            }
            return folderPath === normalizedItemPath || folderPath.startsWith(`${normalizedItemPath}/`)
          })
          .sort((left, right) => getTreePathDepth(left) - getTreePathDepth(right))

        for (const folderPath of expandedFolderPaths) {
          if (folderPath === normalizedItemPath) {
            continue
          }
          const folderName = getPathName(folderPath)
          if (LAZY_TREE_IGNORED_DIR_NAMES.has(folderName)) {
            continue
          }
          const isDirectory = await window.api.file.isDirectory(folderPath).catch(() => false)
          if (!isDirectory) {
            continue
          }
          const children = await loadDirectoryChildren(itemPath, folderPath).catch(() => null)
          if (!children) {
            continue
          }
          nodes = replaceTreeChildren(nodes, folderPath, children)
        }

        if (requestId === fileTreeRequestRef.current) {
          setFileTree(nodes)
        }
      } catch {
        if (requestId === fileTreeRequestRef.current) {
          setFileTree([])
        }
      } finally {
        if (requestId === fileTreeRequestRef.current) {
          setIsFileTreeReady(true)
        }
      }
    },
    [activeItemPath, activeItemType, explorerScope, loadDirectoryChildren, project?.dataPath]
  )

  // 始终指向最新的 loadFileTree，供“切换条目/切换作用域”的副作用调用，避免把 loadFileTree 放进依赖导致误触发
  const loadFileTreeRef = useRef(loadFileTree)
  loadFileTreeRef.current = loadFileTree

  useEffect(() => {
    setFileTree([])
    void loadFileTreeRef.current()
    // Reset open files when switching writing items (folders)
    setOpenFiles([])
    setActiveFileId(null)
    documentStoreRef.current.clear()
    setExpandedKeys([])
    applySingleTreeSelection(null)
    setAutoRevealPath(null)
    setPdfUrl(null)
    setPreviewSource(null)
  }, [applySingleTreeSelection, activeItemId])

  // 仅切换文件浏览器作用域（模块/项目）：重载文件树但保留已打开的标签页与编辑状态
  const prevWritingScopeRef = useRef(explorerScope)
  useEffect(() => {
    if (prevWritingScopeRef.current === explorerScope) return
    prevWritingScopeRef.current = explorerScope
    setExpandedKeys([])
    setFileTree([])
    void loadFileTreeRef.current()
  }, [explorerScope])

  useEffect(() => {
    autoOpenedItemIdsRef.current.clear()
  }, [id])

  useEffect(() => {
    const existingPaths = new Set(flattenTreeNodes(fileTree).map((node) => normalizeTreePath(node.externalPath)))
    const nextSelectedPaths = selectedPaths.filter((path) => existingPaths.has(normalizeTreePath(path)))
    const selectionChanged =
      nextSelectedPaths.length !== selectedPaths.length ||
      nextSelectedPaths.some((path, index) => path !== selectedPaths[index])

    if (selectionChanged) {
      setSelectedPaths(nextSelectedPaths)
    }

    if (selectedPath && !existingPaths.has(normalizeTreePath(selectedPath))) {
      setSelectedPath(nextSelectedPaths[nextSelectedPaths.length - 1] || null)
    }

    if (selectionAnchorPath && !existingPaths.has(normalizeTreePath(selectionAnchorPath))) {
      setSelectionAnchorPath(nextSelectedPaths[nextSelectedPaths.length - 1] || null)
    }
  }, [fileTree, selectedPath, selectedPaths, selectionAnchorPath])

  // File watcher: live refresh tree and opened file content
  const openFilesRef = useRef(openFiles)
  const activeFileIdRef = useRef(activeFileId)
  const lastSelectionSyncedActiveFileIdRef = useRef<string | null>(null)
  openFilesRef.current = openFiles
  activeFileIdRef.current = activeFileId
  expandedKeysRef.current = expandedKeys
  const openingFileRequestsRef = useRef<Map<string, Promise<boolean>>>(new Map())

  const captureActiveEditorViewState = useCallback(() => {
    const currentActiveFileId = activeFileIdRef.current
    if (!currentActiveFileId) {
      return
    }
    const currentFile = openFilesRef.current.find((file) => file.id === currentActiveFileId)
    if (
      !currentFile ||
      currentFile.kind === 'image' ||
      isEIPaperPath(currentFile.path) ||
      getFileExtension(currentFile.path) === 'docx'
    ) {
      return
    }
    const viewState = editorRef.current?.captureViewState?.()
    if (!viewState) {
      return
    }
    documentStoreRef.current.saveViewState(writingWorkspaceKey, currentFile.path, viewState)
    setOpenFiles((files) => files.map((file) => (file.id === currentActiveFileId ? { ...file, viewState } : file)))
  }, [writingWorkspaceKey])

  const activateEditorFile = useCallback(
    (fileId: string) => {
      captureActiveEditorViewState()
      setActiveFileId(fileId)
      setOpenFiles((files) => touchProjectEditorTab(files, fileId))
    },
    [captureActiveEditorViewState]
  )

  const pinOpenFile = useCallback((fileId: string) => {
    setOpenFiles((files) => pinProjectEditorTab(files, fileId))
  }, [])

  const reorderOpenFiles = useCallback((sourceId: string, targetId: string) => {
    setOpenFiles((files) => reorderProjectEditorTabs(files, sourceId, targetId))
  }, [])

  useEffect(() => {
    const file = openFilesRef.current.find((candidate) => candidate.id === activeFileId)
    if (!file || file.kind === 'image' || isEIPaperPath(file.path) || getFileExtension(file.path) === 'docx') {
      return
    }
    const viewState = file.viewState || documentStoreRef.current.get(writingWorkspaceKey, file.path)?.viewState
    if (!viewState) {
      return
    }
    requestAnimationFrame(() => {
      editorRef.current?.restoreViewState?.(viewState)
    })
  }, [activeFileId, writingWorkspaceKey])

  useEffect(() => {
    const watchDir = activeItem?.filePath
    if (!watchDir) return

    window.api.file.startFileWatcher(watchDir, {
      watchExtensions: [],
      debounceMs: 500,
      maxDepth: 10
    })

    const handleFileChange = (data: FileChangeEvent) => {
      const { eventType, filePath } = data

      if (['add', 'unlink', 'addDir', 'unlinkDir', 'refresh'].includes(eventType)) {
        loadFileTree()
      }

      if (eventType === 'change') {
        const normalizedPath = filePath.replace(/\\/g, '/')
        const isDocxChange = getFileExtension(normalizedPath) === 'docx'
        if (!isDocxChange) {
          void loadFileTree()
        }
        const openFile = openFilesRef.current.find((f) => f.path.replace(/\\/g, '/') === normalizedPath)
        if (openFile?.modified) {
          messageApi.warning({
            key: `writing-external-change-${openFile.id}`,
            content: t(
              'writing.externalChangeKeptEdits',
              '文件在外部发生变化，当前标签有未保存修改，已保留编辑器内容。'
            )
          })
          return
        }
        if (
          openFile &&
          (openFile.kind === 'image' || isEIPaperPath(openFile.path) || getFileExtension(openFile.path) === 'docx')
        ) {
          return
        }
        if (openFile) {
          const readToken = documentStoreRef.current.beginRead(writingWorkspaceKey, openFile.path)
          readWritingTextDocument(openFile.path)
            .then((result) => {
              const document = documentStoreRef.current.applyRead(readToken, result)
              if (document && document.content !== openFile.content) {
                setOpenFiles((files) =>
                  files.map((f) =>
                    f.id === openFile.id
                      ? {
                          ...f,
                          content: document.content,
                          modified: false,
                          mtimeMs: document.mtimeMs,
                          size: document.size
                        }
                      : f
                  )
                )
              }
            })
            .catch(() => {
              documentStoreRef.current.failRead(readToken, 'file may have been deleted')
              /* file may have been deleted */
            })
        }
      }
    }

    const cleanup = window.api.file.onFileChange(handleFileChange)

    return () => {
      cleanup()
      window.api.file.stopFileWatcher()
    }
  }, [activeItem?.filePath, loadFileTree, messageApi, writingWorkspaceKey])

  useEffect(() => {
    const handleWorkingFileDiffSaved = (event: Event) => {
      const detail = getWorkingFileDiffSavedDetail(event)
      if (!detail) {
        return
      }

      const normalizedTargetPath = normalizeExternalPath(detail.filePath)
      const openFile = openFilesRef.current.find((file) => normalizeExternalPath(file.path) === normalizedTargetPath)
      if (
        !openFile ||
        openFile.kind === 'image' ||
        isEIPaperPath(openFile.path) ||
        getFileExtension(openFile.path) === 'docx'
      ) {
        return
      }

      void loadFileTree()

      if (openFile.modified) {
        messageApi.warning({
          key: `writing-working-diff-saved-${openFile.id}`,
          content: t(
            'writing.externalChangeKeptEdits',
            '文件已在差异窗口保存；当前标签有未保存修改，已保留编辑器内容。'
          )
        })
        return
      }

      const normalizedContent = normalizeLineEndings(detail.content)
      documentStoreRef.current.updateContent(writingWorkspaceKey, openFile.path, normalizedContent)
      documentStoreRef.current.markSaved(writingWorkspaceKey, openFile.path, {
        mtimeMs: detail.mtimeMs,
        size: detail.size,
        version: detail.mtimeMs
      })
      setOpenFiles((files) =>
        files.map((file) =>
          normalizeExternalPath(file.path) === normalizedTargetPath
            ? {
                ...file,
                content: normalizedContent,
                modified: false,
                mtimeMs: detail.mtimeMs ?? file.mtimeMs,
                size: detail.size ?? file.size
              }
            : file
        )
      )
    }

    window.addEventListener(WORKING_FILE_DIFF_SAVED_EVENT, handleWorkingFileDiffSaved)
    return () => {
      window.removeEventListener(WORKING_FILE_DIFF_SAVED_EVENT, handleWorkingFileDiffSaved)
    }
  }, [loadFileTree, messageApi, t, writingWorkspaceKey])

  const refreshOpenFilesAfterAssistantTurn = useCallback(
    async (payload?: { changedFiles?: string[]; openCodeReview?: OpenCodeReview }) => {
      const changedFiles = payload?.changedFiles?.length
        ? payload.changedFiles
        : payload?.openCodeReview?.diffs.map((diff) => diff.file) || []
      const normalizedChangedPaths = new Set(changedFiles.map((filePath) => normalizeExternalPath(filePath)))
      const currentActiveFileId = activeFileRef.current?.id
      const candidates = openFilesRef.current.filter((file) => {
        if (file.modified) {
          return false
        }

        const normalizedFilePath = normalizeExternalPath(file.path)
        if (normalizedChangedPaths.size > 0) {
          return normalizedChangedPaths.has(normalizedFilePath)
        }

        return currentActiveFileId ? file.id === currentActiveFileId : false
      })

      if (candidates.length === 0) {
        if (normalizedChangedPaths.size > 0) {
          await loadFileTree()
        }
        return
      }

      const updates = (
        await Promise.all(
          candidates.map(async (file) => {
            const readToken = documentStoreRef.current.beginRead(writingWorkspaceKey, file.path)
            try {
              const result = await readWritingTextDocument(file.path)
              const document = documentStoreRef.current.applyRead(readToken, result)
              return document ? { document, id: file.id } : null
            } catch {
              documentStoreRef.current.failRead(readToken, 'assistant refresh failed')
              return null
            }
          })
        )
      ).filter((item): item is { document: ProjectTextDocument; id: string } => !!item)

      if (updates.length > 0) {
        const updateMap = new Map(updates.map((item) => [item.id, item.document]))
        setOpenFiles((files) =>
          files.map((file) => {
            const document = updateMap.get(file.id)
            return document
              ? {
                  ...file,
                  content: document.content,
                  modified: false,
                  mtimeMs: document.mtimeMs,
                  size: document.size
                }
              : file
          })
        )
      }

      await loadFileTree()
    },
    [loadFileTree, writingWorkspaceKey]
  )

  const handleTreeExpand = useCallback(
    (nextExpandedKeys: string[]) => {
      // 作用域根：模块=当前写作条目目录，项目=项目根（不能再按 activeItemPath 过滤，否则项目作用域下点文件夹无反应）
      const normalizedRoot = normalizeTreePath(explorerRoot)
      const scopedExpandedKeys = normalizedRoot
        ? nextExpandedKeys
            .map((entryPath) => normalizeTreePath(entryPath))
            .filter((entryPath) => entryPath === normalizedRoot || entryPath.startsWith(`${normalizedRoot}/`))
        : nextExpandedKeys
      setExpandedKeys(scopedExpandedKeys)
      void loadFileTree(scopedExpandedKeys)
    },
    [explorerRoot, loadFileTree]
  )

  const revealPathInTree = useCallback(
    (path?: string | null, options?: { includeSelf?: boolean }) => {
      if (!path) {
        return
      }
      const normalizedRoot = normalizeTreePath(explorerRoot)
      const normalizedPath = normalizeTreePath(path)
      if (normalizedRoot && normalizedPath && !isPathInsideRoot(normalizedPath, normalizedRoot)) {
        return
      }
      const nextExpandedKeys = ensureExpandedForPath(expandedKeysRef.current, path, {
        workspaceRoot: explorerRoot,
        includeSelf: options?.includeSelf
      })
      handleTreeExpand(nextExpandedKeys)
      setAutoRevealPath(null)
      requestAnimationFrame(() => {
        setAutoRevealPath(normalizedPath)
      })
    },
    [explorerRoot, handleTreeExpand]
  )

  useEffect(() => {
    if (!activeFileId) {
      lastSelectionSyncedActiveFileIdRef.current = null
      return
    }
    const file = openFiles.find((f) => f.id === activeFileId)
    if (!file) return
    if (lastSelectionSyncedActiveFileIdRef.current === activeFileId) return
    lastSelectionSyncedActiveFileIdRef.current = activeFileId
    applySingleTreeSelection(file.path)
  }, [activeFileId, applySingleTreeSelection, openFiles])

  useEffect(() => {
    if (!activeFile) {
      if (previewSource === 'tex') {
        setPreviewSource(null)
      }
      return
    }
    const ext = getFileExtension(activeFile.name)
    if (ext === 'tex') {
      setPreviewSource('tex')
      return
    }
    if (ext !== 'pdf') {
      setPreviewSource(null)
    }
  }, [activeFileId, activeFile, previewSource])

  const openTemplateSwitchDialog = useCallback(
    (options?: { item?: WritingItem | null; sourceFileName?: string | null; sourceFilePath?: string | null }) => {
      const targetItem = options?.item || activeItem
      if (!targetItem) {
        messageApi.warning(t('writing.selectTemplateTarget', '请先选择要切换模板的文档'))
        return
      }

      templateSwitchForm.setFieldsValue({
        templateId: targetItem.templateId || 'plain'
      })
      setTemplateSwitchDialog({
        itemId: targetItem.id,
        open: true,
        sourceFileName: options?.sourceFileName || 'main.tex',
        sourceFilePath: options?.sourceFilePath || (targetItem.filePath ? `${targetItem.filePath}/main.tex` : null)
      })
    },
    [activeItem, messageApi, t, templateSwitchForm]
  )

  const handleUploadTemplateArchive = useCallback(async () => {
    if (!project?.dataPath) {
      messageApi.warning(t('writing.setPathFirst', '请先设置项目路径'))
      return
    }

    modal.confirm({
      title: t('writing.uploadTemplateZip', '上传模板（zip）'),
      content: t(
        'writing.uploadTemplateZipHint',
        '请先把模板文件夹压缩成 .zip，再选择该压缩包。确认后程序会自动解压到当前项目的自定义模板目录。'
      ),
      okText: t('common.confirm', '确认'),
      cancelText: t('common.cancel', '取消'),
      onOk: async () => {
        const archivePath = await window.api.select({
          filters: [{ name: 'ZIP', extensions: ['zip'] }],
          properties: ['openFile']
        })

        if (!archivePath) {
          return
        }

        try {
          const importedTemplate = (await window.api.latex.importTemplateArchive(
            project.dataPath,
            archivePath
          )) as LatexTemplateOption
          await loadAvailableTemplates()
          templateSwitchForm.setFieldsValue({ templateId: importedTemplate.id })
          messageApi.success(
            t('writing.templateUploaded', '模板已导入') +
              `: ${importedTemplate.name || resolveLatexTemplateDisplayName(importedTemplate.id, scannedTemplates)}`
          )
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : String(error)
          messageApi.error(`${t('writing.templateUploadFailed', '导入模板失败')}: ${errorMessage}`)
        }
      }
    })
  }, [loadAvailableTemplates, messageApi, modal, project?.dataPath, scannedTemplates, t, templateSwitchForm])

  // Create new writing item
  const handleCreateItem = useCallback(async () => {
    if (!id || !project?.dataPath) return
    try {
      const values = await form.validateFields()
      const itemType = values.itemType as WritingItem['itemType']
      const templateId = values.templateId || 'plain'
      const selectedTemplate = getAvailableLatexTemplateById(templateId, scannedTemplates)

      // Create folder for item
      const folderPath = `${project.dataPath}/papers/${itemType}_${Date.now()}`
      await window.api.file.mkdir(folderPath)

      // Use item-type-specific template for non-main types, otherwise use selected LaTeX template
      let templateContent: string
      if (itemType !== 'main' && ITEM_TYPE_TEMPLATES[itemType]) {
        templateContent = ITEM_TYPE_TEMPLATES[itemType].content
      } else if (templateId.startsWith('texdist:')) {
        // Scanned template from TeX distribution - generate basic document
        const clsName = templateId.replace('texdist:', '')
        templateContent = `\\documentclass{${clsName}}
\\usepackage{graphicx}
\\usepackage{amsmath,amssymb}

\\title{Paper Title}
\\author{Author Name}
\\date{\\today}

\\begin{document}

\\maketitle

\\begin{abstract}
Your abstract here.
\\end{abstract}

\\section{Introduction}
Your introduction.

\\section{Methods}
Your methods.

\\section{Results}
Your results.

\\section{Conclusion}
Your conclusions.

\\bibliographystyle{plain}
\\bibliography{references}

\\end{document}
`
      } else if (selectedTemplate?.source === 'custom') {
        await materializeCustomLatexTemplate(selectedTemplate, folderPath)
        templateContent = await window.api.fs
          .readText(`${folderPath}/main.tex`)
          .catch(() => LATEX_TEMPLATES.plain.content)
      } else {
        const template = LATEX_TEMPLATES[templateId as keyof typeof LATEX_TEMPLATES]
        templateContent = template?.content || LATEX_TEMPLATES.plain.content
      }

      if (selectedTemplate?.source !== 'custom') {
        const mainTexPath = `${folderPath}/main.tex`
        await window.api.file.write(mainTexPath, templateContent)
      }

      // Create references.bib (only for main papers)
      if (itemType === 'main') {
        const bibPath = `${folderPath}/references.bib`
        const hasBib = await window.api.file.exists(bibPath).catch(() => false)
        if (!hasBib) {
          await window.api.file.write(bibPath, '% Bibliography file\n')
        }
      }

      const newItem: WritingItem = {
        id: uuid(),
        projectId: id,
        itemType,
        templateId,
        filePath: folderPath,
        orderIndex: (writingItems?.length || 0) + 1
      }
      await db.writing_items.add(newItem)
      setActiveItemId(newItem.id)
      setNewItemOpen(false)
      form.resetFields()
      messageApi.success(t('writing.itemCreated', '创建成功'))
    } catch (error) {
      console.error('Failed to create writing item:', error)
      messageApi.error(t('writing.createFailed', '创建失败'))
    }
  }, [id, project?.dataPath, form, messageApi, scannedTemplates, t, writingItems?.length])

  // Delete writing item
  const handleDeleteItem = useCallback(
    async (itemId: string) => {
      const targetItem = writingItems?.find((item) => item.id === itemId)
      const targetFolderPath = normalizeExternalPath(targetItem?.filePath)

      try {
        if (targetFolderPath) {
          await window.api.file.deleteExternalDir(targetFolderPath)
        }

        await db.writing_items.delete(itemId)
        await db.writing_snapshots.where('itemId').equals(itemId).delete()

        if (targetFolderPath) {
          setOpenFiles((prev) =>
            prev.filter((file) => {
              const normalizedFilePath = normalizeExternalPath(file.path)
              return normalizedFilePath !== targetFolderPath && !normalizedFilePath.startsWith(`${targetFolderPath}/`)
            })
          )
          setSelectedPath((prev) => {
            const normalizedSelectedPath = normalizeExternalPath(prev)
            if (!normalizedSelectedPath) {
              return prev
            }
            return normalizedSelectedPath === targetFolderPath ||
              normalizedSelectedPath.startsWith(`${targetFolderPath}/`)
              ? null
              : prev
          })
          setSelectedPaths((paths) =>
            paths.filter((path) => {
              const normalizedPath = normalizeExternalPath(path)
              return normalizedPath !== targetFolderPath && !normalizedPath.startsWith(`${targetFolderPath}/`)
            })
          )
          setSelectionAnchorPath((path) => {
            const normalizedPath = normalizeExternalPath(path)
            return normalizedPath === targetFolderPath || normalizedPath.startsWith(`${targetFolderPath}/`)
              ? null
              : path
          })
        }

        if (id && primaryItemId === itemId) {
          const remaining = writingItems?.filter((i) => i.id !== itemId) || []
          const nextPrimary = remaining.find((i) => i.itemType === 'main') || remaining[0]
          if (nextPrimary) {
            await db.settings.put({ id: getPrimaryWritingKey(id), value: nextPrimary.id })
          } else {
            await db.settings.delete(getPrimaryWritingKey(id))
          }
        }
        if (activeItemId === itemId) {
          const remaining = writingItems?.filter((i) => i.id !== itemId)
          setActiveItemId(remaining && remaining.length > 0 ? remaining[0].id : null)
          setActiveFileId(null)
          setPdfUrl(null)
          setPreviewSource(null)
        }
        messageApi.success(t('common.deleted', '\u5df2\u5220\u9664'))
      } catch (error) {
        console.error('Failed to delete writing item:', error)
        messageApi.error(t('common.deleteFailed', '\u5220\u9664\u5931\u8d25'))
      }
    },
    [activeItemId, id, messageApi, primaryItemId, t, writingItems]
  )

  const handleSetPrimary = useCallback(
    async (itemId: string) => {
      if (!id) return
      await db.settings.put({ id: getPrimaryWritingKey(id), value: itemId })
      messageApi.success(t('writing.primarySet', '已设为主文档'))
    },
    [id, messageApi, t]
  )

  // Open file in tab
  const handleOpenFile = useCallback(
    async (filePath: string, options?: { pinned?: boolean; preview?: boolean }) => {
      const normalizedFilePath = normalizeExternalPath(filePath)
      if (!normalizedFilePath) {
        return false
      }

      const openTab = (file: OpenFile) => {
        captureActiveEditorViewState()
        const result = openProjectEditorTab(openFilesRef.current, file, {
          pinned: options?.pinned ?? options?.preview !== true,
          preview: options?.preview
        })
        setOpenFiles(result.tabs)
        setActiveFileId(result.activeId)
        applySingleTreeSelection(filePath)
        revealPathInTree(filePath)
        return result.activeId
      }

      const existing = openFilesRef.current.find((file) => normalizeExternalPath(file.path) === normalizedFilePath)
      if (existing) {
        openTab(existing)
        const ext = getFileExtension(filePath)
        if (ext === 'eipaper' || ext === 'docx') {
          setShowLog(false)
          setShowPdfPreview(false)
          setPreviewSource(null)
        }
        if (existing.kind === 'image') {
          setShowLog(false)
          setShowPdfPreview(false)
          setPreviewSource(null)
        }
        if (ext === 'tex') {
          setPreviewSource('tex')
          void showExistingPdfPreviewForTex(filePath)
        } else if (ext !== 'eipaper' && ext !== 'docx' && existing.kind !== 'image') {
          setPreviewSource(null)
        }
        return true
      }

      const openingRequest = openingFileRequestsRef.current.get(normalizedFilePath)
      if (openingRequest) {
        const opened = await openingRequest
        const openedFile = openFilesRef.current.find((file) => normalizeExternalPath(file.path) === normalizedFilePath)
        if (openedFile) {
          activateEditorFile(openedFile.id)
          applySingleTreeSelection(filePath)
          revealPathInTree(filePath)
        }
        return opened
      }

      const openRequest = (async () => {
        // Check if it's a directory
        try {
          const isDir = await window.api.file.isDirectory(filePath)
          if (isDir) return false
        } catch {
          // continue
        }

        const ext = getFileExtension(filePath)
        if (ext === 'pdf') {
          revealPathInTree(filePath)
          applySingleTreeSelection(filePath)
          setPdfUrl(buildPreviewFileUrl(filePath))
          setPreviewSource('pdf')
          setShowPdfPreview(true)
          return true
        }

        if (isPreviewableImageFile(filePath)) {
          const name = filePath.split(/[\\/]/).pop() || ''
          const newFile: OpenFile = {
            id: uuid(),
            kind: 'image',
            path: filePath,
            name,
            content: '',
            modified: false,
            url: toFileRenderUri(filePath)
          }
          openTab(newFile)
          setShowLog(false)
          setShowPdfPreview(false)
          setPreviewSource(null)
          return true
        }

        if (ext === 'docx' || ext === 'eipaper') {
          const name = filePath.split(/[\\/]/).pop() || ''
          const stat = await window.api.file.statExternal(filePath).catch(() => null)
          const newFile: OpenFile = {
            id: uuid(),
            path: filePath,
            name,
            content: '',
            modified: false,
            mtimeMs: stat?.mtimeMs,
            size: stat?.size
          }
          openTab(newFile)
          setShowLog(false)
          setShowPdfPreview(false)
          setPreviewSource(null)
          return true
        }

        const supported = await canOpenLocalWritingFile(filePath)
        if (!supported) {
          const relativePath = getRelativeWorkspacePath(filePath, activeItemPath) || filePath
          const fileName = filePath.split(/[\\/]/).pop() || filePath
          const supportedOpenTypeDescriptions = getWritingSupportedOpenTypeDescriptions()

          applySingleTreeSelection(filePath)
          revealPathInTree(filePath)
          setPreviewSource(null)

          modal.warning({
            title: t('writing.unsupportedFileTitle', '该文件暂不支持在写作中直接打开'),
            width: 560,
            content: (
              <div>
                <div>
                  {t(
                    'writing.unsupportedFileDescription',
                    '当前文件看起来不是可直接编辑的纯文本文件，已阻止在写作编辑器中加载，避免出现长时间遮罩或无响应体感。'
                  )}
                </div>
                <div style={{ marginTop: 12 }}>
                  <strong>{t('writing.unsupportedFileName', '文件')}</strong>
                  {`：${fileName}`}
                </div>
                <div>
                  <strong>{t('writing.unsupportedFilePath', '路径')}</strong>
                  {`：${relativePath}`}
                </div>
                <div style={{ marginTop: 12 }}>
                  <strong>{t('writing.supportedFileTypes', '支持直接打开的常见类型')}</strong>
                </div>
                <ul style={{ margin: '8px 0 0', paddingInlineStart: 20 }}>
                  {supportedOpenTypeDescriptions.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            )
          })
          return false
        }

        setOpeningFilePath(filePath)

        try {
          const cachedDocument = documentStoreRef.current.get(writingWorkspaceKey, filePath)
          let document = cachedDocument || null
          if (!document) {
            const readToken = documentStoreRef.current.beginRead(writingWorkspaceKey, filePath)
            try {
              document = documentStoreRef.current.applyRead(readToken, await readWritingTextDocument(filePath))
            } catch (error) {
              documentStoreRef.current.failRead(readToken, error)
              throw error
            }
          }
          if (!document) {
            return false
          }
          const name = filePath.split(/[\\/]/).pop() || ''
          const newFile: OpenFile = {
            id: uuid(),
            path: filePath,
            name,
            content: document.content,
            modified: document.dirty,
            mtimeMs: document.mtimeMs,
            size: document.size,
            viewState: document.viewState
          }
          const openedTabId = openTab(newFile)
          if (cachedDocument && !cachedDocument.dirty) {
            const readToken = documentStoreRef.current.beginRead(writingWorkspaceKey, filePath)
            void readWritingTextDocument(filePath)
              .then((result) => {
                const refreshedDocument = documentStoreRef.current.applyRead(readToken, result)
                if (!refreshedDocument) {
                  return
                }
                setOpenFiles((files) =>
                  files.map((file) =>
                    file.id === openedTabId && !file.modified
                      ? {
                          ...file,
                          content: refreshedDocument.content,
                          modified: false,
                          mtimeMs: refreshedDocument.mtimeMs,
                          size: refreshedDocument.size
                        }
                      : file
                  )
                )
              })
              .catch((error) => {
                documentStoreRef.current.failRead(readToken, error)
              })
          }
          if (ext === 'eipaper') {
            setShowLog(false)
            setShowPdfPreview(false)
          }
          if (ext === 'tex') {
            setPreviewSource('tex')
            void showExistingPdfPreviewForTex(filePath)
          } else {
            setPreviewSource(null)
          }
          return true
        } catch {
          setPreviewSource(null)
          return false
        } finally {
          setOpeningFilePath((current) => (current === filePath ? null : current))
        }
      })()

      openingFileRequestsRef.current.set(normalizedFilePath, openRequest)
      try {
        return await openRequest
      } finally {
        if (openingFileRequestsRef.current.get(normalizedFilePath) === openRequest) {
          openingFileRequestsRef.current.delete(normalizedFilePath)
        }
      }
    },
    [
      activateEditorFile,
      activeItemPath,
      applySingleTreeSelection,
      captureActiveEditorViewState,
      modal,
      revealPathInTree,
      showExistingPdfPreviewForTex,
      t,
      writingWorkspaceKey
    ]
  )

  const handleOpenWorkspaceSearchMatch = useCallback(
    async (match: { filePath: string; lineNumber: number }) => {
      const normalizedMatchPath = normalizeExternalPath(match.filePath)
      revealPathInTree(match.filePath)
      if (activeFile?.path && normalizeExternalPath(activeFile.path) === normalizedMatchPath) {
        pendingEditorLocateRef.current = null
        editorRef.current?.scrollToLine?.(match.lineNumber, { highlight: true })
        return
      }

      pendingEditorLocateRef.current = {
        filePath: match.filePath,
        line: match.lineNumber
      }

      const opened = await handleOpenFile(match.filePath, { pinned: true })
      if (!opened) {
        pendingEditorLocateRef.current = null
      }
    },
    [activeFile?.path, handleOpenFile, revealPathInTree]
  )

  const handleOpenCodeReviewFile = useCallback(
    async (diff: OpenCodeReviewDiff, lineNumber?: number) => {
      const filePath = diff.file
      const normalizedFilePath = normalizeExternalPath(filePath)
      if (!normalizedFilePath) {
        return
      }

      const existingOpenFile = openFilesRef.current.find(
        (file) => normalizeExternalPath(file.path) === normalizedFilePath
      )
      let currentContent =
        existingOpenFile?.kind === 'image' ? undefined : normalizeLineEndings(existingOpenFile?.content || '')
      if (!currentContent) {
        const readToken = documentStoreRef.current.beginRead(writingWorkspaceKey, filePath)
        try {
          const document = documentStoreRef.current.applyRead(readToken, await readWritingTextDocument(filePath))
          currentContent = document?.content
        } catch (error) {
          documentStoreRef.current.failRead(readToken, error)
          currentContent = undefined
        }
      }

      const targetLine = resolveOpenCodeReviewTargetLine(diff, currentContent, lineNumber)
      revealPathInTree(filePath)

      if (activeFileRef.current?.path && normalizeExternalPath(activeFileRef.current.path) === normalizedFilePath) {
        pendingEditorLocateRef.current = null
        if (targetLine) {
          scrollEditorToLineWhenReady(targetLine, currentContent)
        }
        return
      }

      if (targetLine) {
        pendingEditorLocateRef.current = {
          expectedContent: currentContent,
          filePath,
          line: targetLine
        }
      }

      const opened = await handleOpenFile(filePath, { pinned: true })
      if (!opened) {
        pendingEditorLocateRef.current = null
      }
    },
    [handleOpenFile, revealPathInTree, scrollEditorToLineWhenReady, writingWorkspaceKey]
  )

  const handleSelectPath = useCallback(
    async (path: string, options?: TreeSelectionOptions) => {
      const isToggleSelection = Boolean(options?.ctrlKey || options?.metaKey)
      const isRangeSelection = Boolean(options?.shiftKey)
      const isContextMenu = options?.source === 'contextmenu'
      const normalizedPath = normalizeTreePath(path)
      const isAlreadySelected = selectedPaths.some((entryPath) => normalizeTreePath(entryPath) === normalizedPath)

      let nextSelectedPaths = selectedPaths
      let nextSelectedPath: string | null = path
      let nextAnchorPath: string | null = selectionAnchorPath

      if (isContextMenu) {
        nextSelectedPaths = isAlreadySelected ? selectedPaths : [path]
        nextAnchorPath = path
      } else if (isRangeSelection && selectionAnchorPath) {
        const rangeSelectionPaths = getRangeSelectionPaths(fileTree, expandedKeys, selectionAnchorPath, path)
        nextSelectedPaths = isToggleSelection
          ? sortSelectionPaths([...selectedPaths, ...rangeSelectionPaths], fileTree, expandedKeys)
          : rangeSelectionPaths
      } else if (isRangeSelection) {
        nextSelectedPaths = [path]
        nextAnchorPath = path
      } else if (isToggleSelection) {
        nextSelectedPaths = isAlreadySelected
          ? sortSelectionPaths(
              selectedPaths.filter((entryPath) => normalizeTreePath(entryPath) !== normalizedPath),
              fileTree,
              expandedKeys
            )
          : sortSelectionPaths([...selectedPaths, path], fileTree, expandedKeys)
        nextAnchorPath = path
        nextSelectedPath = nextSelectedPaths.some((entryPath) => normalizeTreePath(entryPath) === normalizedPath)
          ? path
          : nextSelectedPaths[nextSelectedPaths.length - 1] || null
      } else {
        nextSelectedPaths = [path]
        nextAnchorPath = path
      }

      if (nextSelectedPaths.length === 0) {
        nextSelectedPath = null
        nextAnchorPath = null
      }

      setSelectedPaths(nextSelectedPaths)
      setSelectedPath(nextSelectedPath)
      setSelectionAnchorPath(nextAnchorPath)

      let isDirectory = Boolean(options?.isDirectory)
      try {
        if (options?.isDirectory === undefined) {
          isDirectory = await window.api.file.isDirectory(path)
        }
        if (isDirectory) {
          setPreviewSource(null)
          return
        }
      } catch {
        // ignore
      }

      const ext = getFileExtension(path)
      if (ext !== 'tex' && ext !== 'pdf') {
        setPreviewSource(null)
      }

      revealPathInTree(path)

      if (isContextMenu || isToggleSelection || isRangeSelection || !nextSelectedPath) {
        return
      }

      await handleOpenFile(nextSelectedPath, { preview: true })
    },
    [expandedKeys, fileTree, handleOpenFile, revealPathInTree, selectedPaths, selectionAnchorPath]
  )

  useEffect(() => {
    if (!activeItem?.id || !preferredTexPath || openFiles.length > 0 || activeFileId) {
      return
    }

    const pendingFocusRequest = pendingWorkspaceFocusRef.current
    if (pendingFocusRequest) {
      if (
        pendingFocusRequest.projectId === id &&
        (!pendingFocusRequest.itemId || pendingFocusRequest.itemId === activeItem.id) &&
        (pendingFocusRequest.filePath || pendingFocusRequest.pdfPath)
      ) {
        return
      }
    }

    if (autoOpenedItemIdsRef.current.has(activeItem.id)) {
      return
    }

    autoOpenedItemIdsRef.current.add(activeItem.id)
    void handleOpenFile(preferredTexPath)
  }, [
    activeItem?.id,
    activeFileId,
    handleOpenFile,
    id,
    openFiles.length,
    preferredTexPath,
    workspaceFocusRequestVersion
  ])

  useEffect(() => {
    const request = pendingWorkspaceFocusRef.current
    if (!request || request.projectId !== id) {
      return
    }
    // itemId '' = whichever item is active: wait until one is, otherwise the item-switch reset that
    // follows would close the tab this request opens
    const targetItemId = request.itemId || activeItemId
    if (!targetItemId || activeItemId !== targetItemId) {
      return
    }

    autoOpenedItemIdsRef.current.add(targetItemId)
    pendingWorkspaceFocusRef.current = null
    let cancelled = false

    const applyWorkspaceFocus = async () => {
      if (request.filePath) {
        if (request.lineNumber) {
          pendingEditorLocateRef.current = {
            filePath: request.filePath,
            line: request.lineNumber
          }
        }

        if (activeFile?.path && normalizeExternalPath(activeFile.path) === normalizeExternalPath(request.filePath)) {
          applySingleTreeSelection(request.filePath)
          revealPathInTree(request.filePath)
          if (request.lineNumber) {
            pendingEditorLocateRef.current = null
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                editorRef.current?.scrollToLine?.(request.lineNumber!, { highlight: true })
              })
            })
          }
        } else {
          revealPathInTree(request.filePath)
          await handleOpenFile(request.filePath)
        }
      }
      if (cancelled) return
      if (request.pdfPath) {
        await handleOpenFile(request.pdfPath)
      }
      if (cancelled) return
      if (request.showPdfPreview) {
        setShowPdfPreview(true)
      }
      if (request.showCompileLog) {
        setShowLog(true)
      }
      if (request.assistantInput?.trim()) {
        if (request.pdfAnnotationApply) {
          pendingPdfAnnotationApplyRef.current = request.pdfAnnotationApply
        }
        const assistantInput = request.assistantInput.trim()
        const assistantInternalSystemPrompt = request.assistantInternalSystemPrompt?.trim()
        expandChatPanel()
        if (request.assistantMode) {
          setChatMode(request.assistantMode)
        }
        setTimeout(
          () => {
            if (request.assistantAutoSend) {
              if (request.pdfAnnotationApply) {
                queueModuleChatSend(assistantInput, {
                  beforeSend: async () => {
                    await ensureBuiltInModuleSkills().catch((error) => {
                      console.warn('Ensure writing built-in skills failed:', error)
                    })
                    const skillReferences = getPdfAnnotationApplySkillReferences()
                    skillReferences.forEach((reference) => chatPanelRef.current?.addSlashReference(reference))
                  },
                  internalSystemPrompt: assistantInternalSystemPrompt,
                  mode: request.assistantMode
                })
                return
              }

              queueModuleChatSend(assistantInput, {
                internalSystemPrompt: assistantInternalSystemPrompt,
                mode: request.assistantMode
              })
              return
            }

            chatPanelRef.current?.appendToInput(assistantInput)
          },
          request.assistantMode ? 260 : 160
        )
      }
    }

    void applyWorkspaceFocus()

    return () => {
      cancelled = true
    }
  }, [
    activeFile?.path,
    activeItemId,
    applySingleTreeSelection,
    handleOpenFile,
    id,
    expandChatPanel,
    queueModuleChatSend,
    revealPathInTree,
    workspaceFocusRequestVersion
  ])

  // Close file tab
  const requestCloseFile = useCallback(
    async (fileId: string) => {
      const file = openFiles.find((f) => f.id === fileId)
      if (!file) return

      const doClose = () => {
        const nextActiveId = pickNextProjectEditorTabId(openFiles, fileId, activeFileId)
        setOpenFiles((files) => files.filter((f) => f.id !== fileId))
        setActiveFileId(nextActiveId)
      }

      if (file.modified) {
        await new Promise<void>((resolve) => {
          modal.confirm({
            title: t('coding.unsavedChanges', '未保存的更改'),
            content: t('coding.unsavedChangesDesc', '关闭前是否保存更改?'),
            okText: t('common.save', '保存'),
            cancelText: t('coding.dontSave', '不保存'),
            onOk: async () => {
              try {
                if (getFileExtension(file.path) === 'docx') {
                  const session = getDocxEditorSession(file.path)
                  if (!session?.save) {
                    throw new Error(t('writing.docx.saveFailed', '保存失败'))
                  }
                  const saved = await session.save()
                  if (!saved) {
                    throw new Error(session.getLastSaveError?.() || t('writing.docx.saveFailed', '保存失败'))
                  }
                } else {
                  const normalized = normalizeLineEndings(file.content)
                  await window.api.file.write(file.path, normalized)
                  const stat = await window.api.file.statExternal(file.path).catch(() => null)
                  documentStoreRef.current.updateContent(writingWorkspaceKey, file.path, normalized)
                  documentStoreRef.current.markSaved(writingWorkspaceKey, file.path, {
                    mtimeMs: stat?.exists && !stat.isDirectory ? stat.mtimeMs : undefined,
                    size: stat?.exists && !stat.isDirectory ? stat.size : undefined,
                    version: stat?.exists && !stat.isDirectory ? stat.mtimeMs : undefined
                  })
                }
                doClose()
                resolve()
              } catch (error) {
                messageApi.error(error instanceof Error ? error.message : t('common.saveFailed', '保存失败'))
                throw error
              }
            },
            onCancel: () => {
              documentStoreRef.current.invalidate(writingWorkspaceKey, file.path)
              doClose()
              resolve()
            }
          })
        })
        return
      }

      doClose()
    },
    [activeFileId, modal, openFiles, t, writingWorkspaceKey]
  )

  const handleCloseFile = useCallback(
    (fileId: string) => {
      void requestCloseFile(fileId)
    },
    [requestCloseFile]
  )

  const handleCloseFiles = useCallback(
    async (fileIds: string[]) => {
      for (const fileId of fileIds) {
        await requestCloseFile(fileId)
      }
    },
    [requestCloseFile]
  )

  const handleLocateFileInTree = useCallback(
    (filePath: string) => {
      applySingleTreeSelection(filePath)
      revealPathInTree(filePath)
    },
    [applySingleTreeSelection, revealPathInTree]
  )

  const persistOpenFileContent = useCallback(
    async (params: { content: string; fileId?: string | null; filePath: string; silent?: boolean }) => {
      const normalized = normalizeLineEndings(params.content)
      await window.api.file.write(params.filePath, normalized)
      const stat = await window.api.file.statExternal(params.filePath).catch(() => null)
      documentStoreRef.current.updateContent(writingWorkspaceKey, params.filePath, normalized)
      documentStoreRef.current.markSaved(writingWorkspaceKey, params.filePath, {
        mtimeMs: stat?.exists && !stat.isDirectory ? stat.mtimeMs : undefined,
        size: stat?.exists && !stat.isDirectory ? stat.size : undefined,
        version: stat?.exists && !stat.isDirectory ? stat.mtimeMs : undefined
      })
      setOpenFiles((files) =>
        files.map((file) => {
          const matches = params.fileId
            ? file.id === params.fileId || normalizeExternalPath(file.path) === normalizeExternalPath(params.filePath)
            : normalizeExternalPath(file.path) === normalizeExternalPath(params.filePath)
          return matches
            ? {
                ...file,
                content: normalized,
                modified: false,
                mtimeMs: stat?.exists && !stat.isDirectory ? stat.mtimeMs : file.mtimeMs,
                size: stat?.exists && !stat.isDirectory ? stat.size : file.size
              }
            : file
        })
      )
      if (!params.silent) {
        messageApi.success(t('common.saved', '已保存'))
      }
    },
    [messageApi, t, writingWorkspaceKey]
  )

  const markOpenFileModified = useCallback((filePath: string, modified: boolean) => {
    const normalizedTarget = normalizeExternalPath(filePath)
    if (!normalizedTarget) return
    setOpenFiles((files) => {
      let changed = false
      const nextFiles = files.map((file) => {
        if (normalizeExternalPath(file.path) !== normalizedTarget) return file
        const nextPinned = modified ? true : file.pinned
        const nextPreview = modified ? false : file.preview
        if (file.modified === modified && file.pinned === nextPinned && file.preview === nextPreview) return file
        changed = true
        return { ...file, modified, pinned: nextPinned, preview: nextPreview }
      })
      return changed ? nextFiles : files
    })
  }, [])

  const saveWritingFile = useCallback(
    async (file: OpenFile | null | undefined, content: string) => {
      if (!file) return
      try {
        if (getFileExtension(file.path) === 'docx') {
          const session = getDocxEditorSession(file.path)
          if (!session?.save) {
            throw new Error(t('writing.docx.saveFailed', '保存失败'))
          }
          const saved = await session.save()
          if (!saved) {
            throw new Error(session.getLastSaveError?.() || t('writing.docx.saveFailed', '保存失败'))
          }
          markOpenFileModified(file.path, false)
        } else {
          await persistOpenFileContent({
            content,
            fileId: file.id,
            filePath: file.path
          })
        }
      } catch (err) {
        logger.error('Failed to save writing file', err as Error, { filePath: file.path })
        messageApi.error(err instanceof Error && err.message ? err.message : t('common.saveFailed', '保存失败'))
      }
    },
    [markOpenFileModified, messageApi, persistOpenFileContent, t]
  )

  const handleSave = useCallback(
    (content: string) => {
      const file =
        openFilesRef.current.find((candidate) => candidate.id === activeFileIdRef.current) || activeFile || null
      if (!file || file.kind === 'image') return
      void saveWritingFile(file, content)
    },
    [activeFile, saveWritingFile]
  )

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isWritingSaveShortcut(event, isRouteActiveRef.current)) return
      const file = openFilesRef.current.find((candidate) => candidate.id === activeFileIdRef.current)
      if (!file || file.kind === 'image') return
      event.preventDefault()
      event.stopPropagation()
      void saveWritingFile(file, editorRef.current?.getValue?.() ?? file.content)
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [saveWritingFile])

  useEffect(() => {
    const unsubscribe = window.api?.webview?.onFindShortcut?.((payload) => {
      if (!isRouteActiveRef.current || payload.alt || payload.shift || !(payload.control || payload.meta)) return
      if (String(payload.key || '').toLowerCase() !== 's') return
      const file = openFilesRef.current.find((candidate) => candidate.id === activeFileIdRef.current)
      if (!file || file.kind === 'image' || getFileExtension(file.path) === 'docx') return
      void saveWritingFile(file, editorRef.current?.getValue?.() ?? file.content)
    })
    return () => {
      unsubscribe?.()
    }
  }, [saveWritingFile])

  const handleSubmitTemplateSwitch = useCallback(async () => {
    if (!templateSwitchDialog.itemId) {
      messageApi.warning(t('writing.selectTemplateTarget', '请先选择要切换模板的文档'))
      return
    }

    const targetItem = writingItems?.find((item) => item.id === templateSwitchDialog.itemId)
    if (!targetItem) {
      messageApi.warning(t('writing.selectTemplateTarget', '请先选择要切换模板的文档'))
      return
    }

    try {
      const values = await templateSwitchForm.validateFields()
      const templateId = String(values.templateId || '').trim()
      const template = getAvailableLatexTemplateById(templateId, scannedTemplates)
      if (!template) {
        messageApi.error(t('writing.templateFailed', '应用模板失败'))
        return
      }

      if (activeFile?.modified) {
        await persistOpenFileContent({
          content: editorRef.current?.getValue?.() ?? activeFile.content,
          fileId: activeFile.id,
          filePath: activeFile.path,
          silent: true
        })
      }

      try {
        await ensureBuiltInModuleSkills()
      } catch {
        // Built-in skill resolution can still be completed lazily by the chat surface.
      }

      const internalPrompt = buildTemplateSwitchPrompt({
        item: targetItem,
        sourceFileName: templateSwitchDialog.sourceFileName,
        sourceFilePath: templateSwitchDialog.sourceFilePath,
        template
      })
      queueInternalModuleTask('请切换当前文稿模板', internalPrompt, {
        assistantTextMode: 'tools_only',
        includeCurrentContext: true,
        selectedSkills: [WRITING_TEMPLATE_SWITCH_SKILL]
      })
      setTemplateSwitchDialog({ open: false })
      templateSwitchForm.resetFields()
      messageApi.info(t('writing.templateSentToAi', '已发送给右侧 AI 助手处理模板切换'))
    } catch (error) {
      if (error && typeof error === 'object' && 'errorFields' in error) {
        return
      }
      messageApi.error(t('writing.templateFailed', '应用模板失败'))
    }
  }, [
    activeFile,
    messageApi,
    persistOpenFileContent,
    queueInternalModuleTask,
    scannedTemplates,
    t,
    templateSwitchDialog.itemId,
    templateSwitchDialog.sourceFileName,
    templateSwitchDialog.sourceFilePath,
    templateSwitchForm,
    writingItems
  ])

  const handleChange = useCallback(
    (content: string) => {
      if (!activeFileId) return
      const currentFile = openFilesRef.current.find((file) => file.id === activeFileId)
      const normalized = normalizeLineEndings(content)
      if (currentFile && normalizeLineEndings(currentFile.content) === normalized) {
        return
      }
      if (currentFile) {
        documentStoreRef.current.updateContent(writingWorkspaceKey, currentFile.path, normalized)
      }
      setOpenFiles((files) =>
        files.map((f) => {
          if (f.id !== activeFileId) return f
          return { ...f, content: normalized, modified: true, pinned: true, preview: false }
        })
      )
    },
    [activeFileId, writingWorkspaceKey]
  )

  const openLatexRewriteDialog = useCallback(() => {
    if (!activeFile || !activeFileIsTex) {
      messageApi.warning(t('writing.latexRewrite.openTexFirst', '请先打开一个 LaTeX 源文件'))
      return
    }

    const selection = editorRef.current?.getSelection?.()
    if (!selection?.selectedText.trim()) {
      messageApi.warning(t('writing.latexRewrite.selectTextFirst', '请先选中一段需要处理的 LaTeX 文本'))
      return
    }

    setLatexRewriteDialog({
      open: true,
      selection: {
        fileName: activeFile.name,
        filePath: activeFile.path,
        ...selection
      }
    })
    setLatexRewriteMode('medium')
    setLatexRewriteKinds(['plagiarism', 'ai_rate'])
    setLatexRewriteNotes('')
  }, [activeFile, activeFileIsTex, messageApi])

  const sendLatexRewriteRequest = useCallback(async () => {
    const selection = latexRewriteDialog.selection
    if (!activeFile || !selection) {
      messageApi.warning(t('writing.latexRewrite.noTarget', '没有可发送的处理目标'))
      return
    }
    if (!latexRewriteKinds.length) {
      messageApi.warning(t('writing.latexRewrite.selectKind', '请至少选择一种处理目标'))
      return
    }
    if (normalizeExternalPath(activeFile.path) !== normalizeExternalPath(selection.filePath)) {
      messageApi.warning(t('writing.latexRewrite.fileSwitched', '当前文件已切换，请重新选中文本后再处理'))
      return
    }

    try {
      await persistOpenFileContent({
        content: editorRef.current?.getValue?.() ?? activeFile.content,
        fileId: activeFile.id,
        filePath: activeFile.path,
        silent: true
      })
    } catch {
      messageApi.error(t('common.saveFailed', '保存失败'))
      return
    }

    try {
      await ensureBuiltInModuleSkills()
    } catch {
      // Selected built-in skills can still be resolved lazily by the chat surface.
    }

    const internalPrompt = buildLatexRewritePrompt({
      kinds: latexRewriteKinds,
      mode: latexRewriteMode,
      notes: latexRewriteNotes,
      selection
    })
    queueInternalModuleTask('请按选择要求改写当前 LaTeX 片段', internalPrompt, {
      assistantTextMode: 'tools_only',
      includeCurrentContext: true,
      selectedSkills: getWritingRewriteSkillReferences(latexRewriteKinds)
    })
    setLatexRewriteDialog({ open: false })
    messageApi.info(t('writing.latexRewrite.sent', '已发送给右侧 AI 助手'))
  }, [
    activeFile,
    latexRewriteDialog.selection,
    latexRewriteKinds,
    latexRewriteMode,
    latexRewriteNotes,
    messageApi,
    persistOpenFileContent,
    queueInternalModuleTask,
    t
  ])

  const handleTabChange = useCallback(
    async (fileId: string) => {
      activateEditorFile(fileId)
      const file = openFiles.find((f) => f.id === fileId)
      if (file) {
        applySingleTreeSelection(file.path)
        revealPathInTree(file.path)
        if (getFileExtension(file.path) === 'tex') {
          setPreviewSource('tex')
          await showExistingPdfPreviewForTex(file.path)
        }
      }
    },
    [activateEditorFile, applySingleTreeSelection, openFiles, revealPathInTree, showExistingPdfPreviewForTex]
  )

  const resolvePdfSelectionReference = useCallback(
    async ({ pageNumber, x, y }: { pageNumber: number; x: number; y: number }) => {
      if (!pdfUrl) {
        return null
      }

      const pdfPath = previewFileUrlToPath(pdfUrl)
      const candidates = [
        { x, y },
        { x, y: Math.max(0, y - 4) },
        { x, y: y + 4 },
        { x: Math.max(0, x - 4), y },
        { x: x + 4, y }
      ]

      for (const candidate of candidates) {
        const result = await window.api.latex
          .inverseSearch(pdfPath, pageNumber, candidate.x, candidate.y)
          .catch(() => null)
        if (result?.success && result.inputPath && result.line) {
          return {
            inputPath: result.inputPath,
            line: result.line,
            label: `${result.inputPath}:L${result.line}`
          }
        }
      }

      return {
        inputPath: null,
        line: null,
        label: `${pdfPath}:P${pageNumber}`
      }
    },
    [pdfUrl]
  )

  const persistActiveItemPdfPreviewState = useCallback(
    async (
      updater: (state: { annotations: PdfAnnotationRecord[]; aiChanges: PdfAiChangeRecord[] }) => {
        annotations?: PdfAnnotationRecord[]
        aiChanges?: PdfAiChangeRecord[]
      }
    ) => {
      if (!activeItemId) {
        return
      }

      const item = await db.writing_items.get(activeItemId)
      if (!item) {
        return
      }

      const currentAnnotations = parsePdfAnnotationsJson(item.pdfAnnotationsJson)
      const currentAiChanges = parsePdfAiChangesJson(item.pdfAiChangesJson)
      const nextState = updater({
        annotations: currentAnnotations,
        aiChanges: currentAiChanges
      })

      await db.writing_items.update(activeItemId, {
        pdfAnnotationsJson: serializePdfAnnotations(nextState.annotations ?? currentAnnotations),
        pdfAiChangesJson: serializePdfAiChanges(nextState.aiChanges ?? currentAiChanges)
      })
    },
    [activeItemId]
  )

  const persistActiveItemPdfAnnotations = useCallback(
    async (updater: (records: PdfAnnotationRecord[]) => PdfAnnotationRecord[]) => {
      await persistActiveItemPdfPreviewState(({ annotations, aiChanges }) => ({
        annotations: updater(annotations),
        aiChanges
      }))
    },
    [persistActiveItemPdfPreviewState]
  )

  const persistActiveItemPdfAiChanges = useCallback(
    async (updater: (records: PdfAiChangeRecord[]) => PdfAiChangeRecord[]) => {
      await persistActiveItemPdfPreviewState(({ annotations, aiChanges }) => ({
        annotations,
        aiChanges: updater(aiChanges)
      }))
    },
    [persistActiveItemPdfPreviewState]
  )

  const handleAssistantTurnSettled = useCallback(
    async (payload: {
      changedFiles?: string[]
      interrupted: boolean
      openCodeParts?: OpenCodeMessagePart[]
      openCodeReview?: OpenCodeReview
    }) => {
      const pendingPdfAnnotationApply = pendingPdfAnnotationApplyRef.current
      pendingPdfAnnotationApplyRef.current = null

      await refreshOpenFilesAfterAssistantTurn(payload)

      if (!pendingPdfAnnotationApply?.annotationIds.length) {
        return
      }

      if (!payload.interrupted && hasSuccessfulPdfAnnotationCommit(payload.openCodeParts)) {
        return
      }

      await persistActiveItemPdfAnnotations((records) =>
        setPdfAnnotationsApplyState(
          records,
          pendingPdfAnnotationApply.pdfPath,
          pendingPdfAnnotationApply.annotationIds,
          'idle'
        )
      )
    },
    [persistActiveItemPdfAnnotations, refreshOpenFilesAfterAssistantTurn]
  )

  const getLatestPdfAnnotationsForApply = useCallback(async () => {
    if (!activeItemId || !currentPdfAnnotationPath) {
      return [] as PdfAnnotationRecord[]
    }

    const item = await db.writing_items.get(activeItemId)
    return filterPdfAnnotationsByPath(parsePdfAnnotationsJson(item?.pdfAnnotationsJson), currentPdfAnnotationPath)
  }, [activeItemId, currentPdfAnnotationPath])

  const handleAddPdfAnnotation = useCallback(
    async (payload: PdfPreviewSelectionPayload, comment: string) => {
      if (!currentPdfAnnotationPath || !activeItemId) {
        return
      }

      const reference = await resolvePdfSelectionReference(payload)
      if (!reference) {
        return
      }

      const now = new Date().toISOString()
      const nextRecord: PdfAnnotationRecord = {
        id: uuid(),
        pdfPath: currentPdfAnnotationPath,
        pageNumber: payload.pageNumber,
        x: payload.x,
        y: payload.y,
        text: payload.text.trim(),
        rects: payload.rects,
        anchorKey: buildPdfAnnotationAnchorKey(payload, reference.inputPath, reference.line),
        sourceLabel: reference.label,
        sourceInputPath: reference.inputPath,
        sourceLine: reference.line,
        comments: [
          {
            id: uuid(),
            content: comment.trim(),
            createdAt: now
          }
        ],
        applyState: 'idle',
        createdAt: now,
        updatedAt: now
      }

      await persistActiveItemPdfAnnotations((records) => upsertPdfAnnotation(records, nextRecord))
    },
    [activeItemId, currentPdfAnnotationPath, persistActiveItemPdfAnnotations, resolvePdfSelectionReference]
  )

  const handleAddPdfAnnotationComment = useCallback(
    async (annotationId: string, content: string) => {
      if (!currentPdfAnnotationPath || !content.trim()) {
        return
      }

      const now = new Date().toISOString()
      await persistActiveItemPdfAnnotations((records) =>
        addPdfAnnotationComment(records, currentPdfAnnotationPath, annotationId, {
          id: uuid(),
          content: content.trim(),
          createdAt: now,
          updatedAt: now
        })
      )
    },
    [currentPdfAnnotationPath, persistActiveItemPdfAnnotations]
  )

  const handleUpdatePdfAnnotationComment = useCallback(
    async (annotationId: string, commentId: string, content: string) => {
      if (!currentPdfAnnotationPath || !content.trim()) {
        return
      }

      await persistActiveItemPdfAnnotations((records) =>
        updatePdfAnnotationComment(records, currentPdfAnnotationPath, annotationId, commentId, content.trim())
      )
    },
    [currentPdfAnnotationPath, persistActiveItemPdfAnnotations]
  )

  const handleDeletePdfAnnotationComment = useCallback(
    async (annotationId: string, commentId: string) => {
      if (!currentPdfAnnotationPath) {
        return
      }

      await persistActiveItemPdfAnnotations((records) =>
        deletePdfAnnotationComment(records, currentPdfAnnotationPath, annotationId, commentId)
      )
    },
    [currentPdfAnnotationPath, persistActiveItemPdfAnnotations]
  )

  const handleDeletePdfAiChange = useCallback(
    async (changeId: string) => {
      if (!currentPdfAnnotationPath) {
        return
      }

      await persistActiveItemPdfAiChanges((records) =>
        removePdfAiChangesByIds(records, currentPdfAnnotationPath, [changeId])
      )
    },
    [currentPdfAnnotationPath, persistActiveItemPdfAiChanges]
  )

  const handlePdfSelectionAddToChat = useCallback(
    async (payload: PdfPreviewSelectionPayload) => {
      const reference = await resolvePdfSelectionReference(payload)
      if (!reference) {
        return
      }

      expandChatPanel()
      setTimeout(() => {
        const selectedText = payload.text.trim()
        const reminder = '如果你修改了 LaTeX，请在完成后重新编译 PDF。'

        if (activeItemId) {
          const fileName = reference.inputPath?.split(/[\\/]/).pop() || 'PDF'
          const title =
            reference.inputPath && reference.line ? `${fileName}:L${reference.line}` : `PDF:P${payload.pageNumber}`
          const anchorKey = buildPdfAnnotationAnchorKey(payload, reference.inputPath, reference.line)
          const slashReference: SlashReferenceIndexItem = {
            key: `writing:pdf:${activeItemId}:${anchorKey}`,
            moduleType: 'writing',
            itemId: activeItemId,
            title,
            subtitle: 'PDF 引用',
            description: selectedText || reference.label,
            contextText: [
              `- 来源：${reference.label}`,
              '- 选中文本：',
              selectedText || '（未选中文本，按当前位置引用）',
              '',
              `- 额外要求：${reminder}`
            ].join('\n')
          }
          chatPanelRef.current?.addSlashReference(slashReference)
          return
        }

        const textToAdd = [reference.label, selectedText, reminder].filter(Boolean).join('\n')
        chatPanelRef.current?.appendToInput(textToAdd)
      }, 120)
    },
    [activeItemId, expandChatPanel, resolvePdfSelectionReference]
  )

  const syncPdfPreviewToEditor = useCallback(
    async ({ pageNumber, x, y }: { pageNumber: number; x: number; y: number }, options?: { allowOpen?: boolean }) => {
      const allowOpen = options?.allowOpen ?? true
      const reference = await resolvePdfSelectionReference({ pageNumber, x, y })
      if (!reference?.inputPath || !reference.line || !isNavigableWritingSourcePath(reference.inputPath)) {
        return
      }

      const normalizedPath = normalizeExternalPath(reference.inputPath)
      const lastSync = lastPdfSyncRef.current
      if (lastSync && normalizeExternalPath(lastSync.filePath) === normalizedPath && lastSync.line === reference.line) {
        return
      }

      lastPdfSyncRef.current = {
        filePath: reference.inputPath,
        line: reference.line
      }

      if (activeFile?.path && normalizeExternalPath(activeFile.path) === normalizedPath) {
        pendingEditorLocateRef.current = null
        applySingleTreeSelection(reference.inputPath)
        revealPathInTree(reference.inputPath)
        editorRef.current?.scrollToLine?.(reference.line, { highlight: true })
        return
      }

      if (!allowOpen) {
        return
      }

      pendingEditorLocateRef.current = {
        filePath: reference.inputPath,
        line: reference.line
      }

      await handleOpenFile(reference.inputPath)
    },
    [activeFile?.path, applySingleTreeSelection, handleOpenFile, resolvePdfSelectionReference, revealPathInTree]
  )

  const handlePdfViewportSync = useCallback(
    async ({ pageNumber, x, y }: { pageNumber: number; x: number; y: number }) => {
      await syncPdfPreviewToEditor(
        { pageNumber, x, y },
        {
          allowOpen: false
        }
      )
    },
    [syncPdfPreviewToEditor]
  )

  const handleOpenPdfPreviewWindow = useCallback(async () => {
    if (!id || !activeItemId || !pdfUrl) {
      return
    }

    const opened = await window.api.writing
      .openPdfPreviewWindow({
        projectId: id,
        itemId: activeItemId,
        pdfPath: previewFileUrlToPath(pdfUrl),
        filePath: activeFile?.path ?? null
      })
      .catch(() => false)

    if (opened) {
      setShowPdfPreview(false)
    }
  }, [activeFile?.path, activeItemId, id, pdfUrl])

  const handlePdfPreviewClick = useCallback(
    async ({ pageNumber, x, y }: { pageNumber: number; x: number; y: number }) => {
      await syncPdfPreviewToEditor({ pageNumber, x, y })
    },
    [syncPdfPreviewToEditor]
  )

  const handleCompile = useCallback(async () => {
    if (!activeFile) return
    const ext = activeFile.name.split('.').pop()?.toLowerCase()
    if (ext !== 'tex') {
      messageApi.warning(t('writing.selectTexFile', '请打开.tex文件进行编译'))
      return
    }
    let watcherPaused = false
    setCompiling(true)
    try {
      const revokeBlobUrl = () => {
        if (pdfUrl && pdfUrl.startsWith('blob:')) {
          URL.revokeObjectURL(pdfUrl)
        }
      }

      let localTexAvailable = false
      try {
        const dist = await window.api.latex.detect()
        localTexAvailable = !!dist
      } catch {
        localTexAvailable = false
      }

      if (!localTexAvailable) {
        openTexSetupModal()
        return
      }

      await window.api.file.pauseFileWatcher()
      watcherPaused = true

      // Save before compile
      if (activeFile.modified) {
        await persistOpenFileContent({
          content: activeFile.content,
          fileId: activeFile.id,
          filePath: activeFile.path,
          silent: true
        })
      }

      // Stream compile log in real-time
      setCompileLog('')
      setShowLog(true)
      const cleanupLogListener = window.api.latex.onCompileLog((chunk: string) => {
        setCompileLog((prev) => prev + chunk)
      })

      // Determine compile recipe from template (default: xelatex)
      const templateDef = activeItem?.templateId
        ? LATEX_TEMPLATES[activeItem.templateId as keyof typeof LATEX_TEMPLATES]
        : undefined
      const compileRecipe = templateDef?.recipe || 'xelatex'

      const result = await window.api.latex.compile(activeFile.path, compileRecipe)
      cleanupLogListener()
      setCompileLog(result.log || '')
      const attentionRequired = Boolean(result.diagnosisMessage)
      if (result.pdfPath) {
        revokeBlobUrl()
        const fileUrl = buildPreviewFileUrl(result.pdfPath)
        setPdfUrl(fileUrl)
        setPreviewSource('tex')
        setShowPdfPreview(true)
      }
      if (result.success && result.pdfPath && !attentionRequired) {
        messageApi.success({
          content:
            t('writing.compileSuccess', '\u7f16\u8bd1\u6210\u529f') +
            ' ✅ PDF ' +
            t('writing.generated', '\u5df2\u751f\u6210'),
          duration: 5
        })
      } else {
        setShowLog(true)
        const errorMsg =
          result.diagnosisMessage || result.errors?.[0] || t('writing.compileFailed', '\u7f16\u8bd1\u5931\u8d25')
        if (attentionRequired && result.pdfPath) {
          messageApi.warning(errorMsg)
        } else {
          messageApi.error(errorMsg)
        }
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err)
      setCompileLog(errMsg)
      setShowLog(true)
      messageApi.error(t('writing.compileFailed', '\u7f16\u8bd1\u5931\u8d25') + ': ' + errMsg)
    } finally {
      if (watcherPaused) {
        await window.api.file.resumeFileWatcher()
      }
      setCompiling(false)
    }
  }, [activeFile, activeItem?.templateId, messageApi, openTexSetupModal, pdfUrl, persistOpenFileContent, t])

  const handleClean = useCallback(() => {
    // SwiftLaTeX uses in-memory compilation; no auxiliary cleanup needed
    messageApi.info(
      t('writing.cleaned', '\u5185\u7f6e\u7f16\u8bd1\u5668\u65e0\u9700\u6e05\u7406\u8f85\u52a9\u6587\u4ef6')
    )
  }, [t, messageApi])

  const handleApplyPdfAnnotations = useCallback(async () => {
    if (!currentPdfAnnotationPath) {
      return
    }

    const latestAnnotations = await getLatestPdfAnnotationsForApply()
    if (!latestAnnotations.length) {
      window.toast?.info?.(t('writing.pdfAnnotations.noneToApply', '当前没有可应用的 PDF 批注'))
      return
    }

    const annotationIds = latestAnnotations.map((annotation) => annotation.id)
    await persistActiveItemPdfAnnotations((records) =>
      setPdfAnnotationsApplyState(records, currentPdfAnnotationPath, annotationIds, 'applying')
    )

    pendingPdfAnnotationApplyRef.current = {
      pdfPath: currentPdfAnnotationPath,
      annotationIds
    }

    try {
      await ensureBuiltInModuleSkills()
    } catch (error) {
      console.warn('Ensure writing built-in skills failed:', error)
    }

    const internalPrompt = buildPdfAnnotationApplyMessage(latestAnnotations, {
      itemId: activeItemId,
      pdfPath: currentPdfAnnotationPath
    })
    queueInternalModuleTask('请根据 PDF 批注修改文稿', internalPrompt, {
      beforeSend: () => {
        const skillReferences = getPdfAnnotationApplySkillReferences()
        skillReferences.forEach((reference) => chatPanelRef.current?.addSlashReference(reference))
      }
    })
  }, [
    activeItemId,
    currentPdfAnnotationPath,
    getLatestPdfAnnotationsForApply,
    persistActiveItemPdfAnnotations,
    queueInternalModuleTask
  ])
  // Cross-module generate -> switch to Plan mode automatically
  const handleCrossGenerate = useCallback(
    async (request: CrossGeneratePromptRequest) => {
      if (!id || !project) return
      chatPanelRef.current?.stop()
      setChatLoading(false)
      queueInternalModuleTask(request.visiblePrompt, request.internalSystemPrompt, { mode: 'plan' })
    },
    [id, project, queueInternalModuleTask]
  )

  const resolveTargetDirectory = useCallback(
    async (targetPath?: string | null) => {
      const fallbackPath = activeItem?.filePath || activeItemPath
      const requestedPath = targetPath || selectedPath || fallbackPath

      if (!requestedPath) {
        throw new Error('写作工作区路径不可用')
      }

      const isDirectory = await window.api.file.isDirectory(requestedPath).catch(() => false)
      return isDirectory ? requestedPath : requestedPath.replace(/[\\/][^\\/]+$/, '')
    },
    [activeItem?.filePath, activeItemPath, selectedPath]
  )

  const handleImportWordDocument = useCallback(
    async (targetPath?: string | null) => {
      const importMessageKey = `docx-import-${Date.now()}`
      try {
        const selectedPath = await window.api.select({
          properties: ['openFile'],
          filters: [{ name: 'Word Document', extensions: ['docx'] }],
          title: t('writing.docx.importWord', '导入 Word 文档')
        })
        if (!selectedPath) {
          return
        }

        const targetDir = await resolveTargetDirectory(targetPath)
        messageApi.loading({
          content: t('writing.docx.importingWord', '正在导入 Word 文档...'),
          duration: 0,
          key: importMessageKey
        })
        const copiedPaths = await window.api.file.copyExternalEntries([selectedPath], targetDir, 'autoRename')
        const copiedPath = copiedPaths[0]
        if (!copiedPath) {
          messageApi.info({ content: t('common.cancelled', '已取消'), key: importMessageKey })
          return
        }

        await loadFileTree()
        revealPathInTree(copiedPath)
        await handleOpenFile(copiedPath)
        messageApi.success({ content: t('writing.docx.importedWord', 'Word 文档已导入'), key: importMessageKey })
      } catch (error) {
        logger.error('Failed to import Word document', error as Error)
        messageApi.error({
          content: error instanceof Error ? error.message : t('writing.docx.importWordFailed', '导入 Word 失败'),
          key: importMessageKey
        })
      }
    },
    [handleOpenFile, loadFileTree, messageApi, resolveTargetDirectory, revealPathInTree, t]
  )

  const handleCreateWordDocument = useCallback(async () => {
    if (!activeItem?.filePath || !newWordFileName.trim()) return
    try {
      const targetDir = await resolveTargetDirectory()
      const outputFileName = appendFileExtension(newWordFileName, 'docx')
      if (/[<>:"/\\|?*]/.test(outputFileName)) {
        messageApi.warning(t('writing.docx.invalidWordFileName', '文件名不能包含特殊字符'))
        return
      }

      const outputPath = `${targetDir}/${outputFileName}`
      const exists = await window.api.file.exists(outputPath).catch(() => false)
      if (exists) {
        messageApi.warning(t('writing.docx.wordFileExists', '同名 Word 文档已存在'))
        return
      }

      await window.api.office.docxCreate({
        outputPath,
        paragraphs: ['']
      })
      const nextExpandedKeys = ensureExpandedForPath(expandedKeys, outputPath, {
        workspaceRoot: activeItem.filePath
      })
      handleTreeExpand(nextExpandedKeys)
      await loadFileTree()
      revealPathInTree(outputPath)
      await handleOpenFile(outputPath, { pinned: true })
      setNewWordOpen(false)
      setNewWordFileName('')
      messageApi.success(t('writing.docx.wordCreated', 'Word 文档已创建'))
    } catch (error) {
      logger.error('Failed to create Word document', error as Error)
      messageApi.error(error instanceof Error ? error.message : t('writing.docx.createWordFailed', '新建 Word 失败'))
    }
  }, [
    activeItem?.filePath,
    expandedKeys,
    handleOpenFile,
    handleTreeExpand,
    loadFileTree,
    messageApi,
    newWordFileName,
    resolveTargetDirectory,
    revealPathInTree,
    t
  ])

  const handleEIPaperMigrated = useCallback(
    async (sourcePath: string, result: { notesPath?: string; outputPath?: string }, options: { open: boolean }) => {
      await loadFileTree()
      if (result.outputPath) {
        revealPathInTree(result.outputPath)
        if (options.open) {
          setOpenFiles((files) =>
            files.filter((file) => normalizeExternalPath(file.path) !== normalizeExternalPath(sourcePath))
          )
          await handleOpenFile(result.outputPath)
        }
      }
      if (result.notesPath) {
        revealPathInTree(result.notesPath)
      }
    },
    [handleOpenFile, loadFileTree, revealPathInTree]
  )

  // Create new file/folder in file tree
  const handleCreateFile = useCallback(async () => {
    if (!activeItem?.filePath || !newFileName.trim()) return
    try {
      const basePath = activeItem.filePath
      const isFolder = selectedPath ? await window.api.file.isDirectory(selectedPath) : true
      const parentPath = isFolder ? selectedPath || basePath : selectedPath?.replace(/[\\/][^\\/]+$/, '') || basePath
      const newPath = `${parentPath}/${newFileName.trim()}`
      const nextExpandedKeys = ensureExpandedForPath(expandedKeys, newPath, {
        workspaceRoot: activeItem.filePath,
        includeSelf: newFileIsFolder
      })

      if (newFileIsFolder) {
        await window.api.file.mkdir(newPath)
      } else {
        await window.api.file.write(newPath, '')
      }

      handleTreeExpand(nextExpandedKeys)
      await loadFileTree()
      if (newFileIsFolder) {
        applySingleTreeSelection(newPath)
        revealPathInTree(newPath, { includeSelf: true })
      } else {
        await handleOpenFile(newPath)
      }
      setNewFileOpen(false)
      setNewFileName('')
      messageApi.success(t('coding.created', '\u521b\u5efa\u6210\u529f'))
    } catch (error) {
      console.error('Failed to create:', error)
      messageApi.error(t('coding.createFailed', '\u521b\u5efa\u5931\u8d25'))
    }
  }, [
    activeItem?.filePath,
    applySingleTreeSelection,
    expandedKeys,
    handleOpenFile,
    handleTreeExpand,
    loadFileTree,
    messageApi,
    newFileIsFolder,
    newFileName,
    revealPathInTree,
    selectedPath,
    t
  ])

  const handleCopyFileTreeEntries = useCallback(
    async (paths: string[]) => {
      const sourcePaths = collapseNestedSelectionPaths(paths)
      if (!sourcePaths.length) {
        return
      }

      const copiedToSystemClipboard = await window.api.file.setClipboardEntries(sourcePaths)
      if (!copiedToSystemClipboard) {
        await navigator.clipboard.writeText(sourcePaths.join('\n')).catch(() => {})
      }

      messageApi.success(
        sourcePaths.length > 1
          ? t('coding.copiedItems', {
              count: sourcePaths.length,
              defaultValue: `已复制 ${sourcePaths.length} 项`
            })
          : t('common.copied', '已复制')
      )
    },
    [messageApi, t]
  )

  // Delete file from tree
  const handleDeleteFile = useCallback(
    (paths: string[]) => {
      const deletePaths = collapseNestedSelectionPaths(paths)
      if (!deletePaths.length) {
        return
      }

      modal.confirm({
        title: t('common.delete', '删除'),
        content:
          deletePaths.length > 1
            ? t('coding.deleteMultiConfirm', {
                count: deletePaths.length,
                defaultValue: `确定要删除这 ${deletePaths.length} 项吗？`
              })
            : t('coding.deleteSingleConfirm', {
                name: getFileNameFromPath(deletePaths[0]),
                defaultValue: `确定要删除“${getFileNameFromPath(deletePaths[0])}”吗？`
              }),
        okText: t('common.delete', '删除'),
        cancelText: t('common.cancel', '取消'),
        okButtonProps: {
          danger: true
        },
        onOk: async () => {
          try {
            for (const filePath of deletePaths) {
              const isDirectory = await window.api.file.isDirectory(filePath)
              if (isDirectory) {
                await window.api.file.deleteExternalDir(filePath)
              } else {
                await window.api.file.deleteExternalFile(filePath)
              }
            }

            const deletedPathSet = deletePaths.map((filePath) => normalizeTreePath(filePath))
            const openedFilesToClose = openFiles.filter((file) => {
              const normalizedPath = normalizeTreePath(file.path)
              return deletedPathSet.some(
                (deletedPath) => normalizedPath === deletedPath || normalizedPath.startsWith(`${deletedPath}/`)
              )
            })
            for (const openedFile of openedFilesToClose) {
              handleCloseFile(openedFile.id)
            }

            await loadFileTree()
            messageApi.success(
              deletePaths.length > 1
                ? t('coding.deletedItems', {
                    count: deletePaths.length,
                    defaultValue: `已删除 ${deletePaths.length} 项`
                  })
                : t('common.deleted', '已删除')
            )
          } catch (error) {
            console.error('Failed to delete:', error)
            messageApi.error(error instanceof Error ? error.message : t('common.deleteFailed', '删除失败'))
            throw error
          }
        }
      })
    },
    [openFiles, handleCloseFile, loadFileTree, t, messageApi, modal]
  )

  // Rename file/folder
  const handleRenameFile = useCallback(
    async (oldPath: string, newName: string) => {
      try {
        const node = findTreeNode(fileTree, oldPath)
        const isDir = node?.type === 'folder'
        if (isDir) {
          await window.api.file.renameDir(oldPath, newName)
        } else {
          await window.api.file.rename(oldPath, newName)
        }
        const newPath = buildSiblingPath(oldPath, newName)
        setOpenFiles((files) =>
          files.map((f) => {
            const nextPath = replacePathPrefix(f.path, oldPath, newPath)
            if (nextPath !== f.path) {
              return { ...f, path: nextPath, name: nextPath.split(/[\\/]/).pop() || f.name }
            }
            return f
          })
        )
        setSelectedPath((path) => (path ? replacePathPrefix(path, oldPath, newPath) : path))
        setSelectedPaths((paths) => paths.map((path) => replacePathPrefix(path, oldPath, newPath)))
        setSelectionAnchorPath((path) => (path ? replacePathPrefix(path, oldPath, newPath) : path))
        await loadFileTree()
        revealPathInTree(newPath, { includeSelf: isDir })
        messageApi.success(t('common.renamed', '已重命名'))
      } catch (error) {
        console.error('Failed to rename:', error)
        messageApi.error(t('common.renameFailed', '重命名失败'))
      }
    },
    [fileTree, loadFileTree, messageApi, revealPathInTree, t]
  )

  const handlePasteIntoFileTree = useCallback(
    async (targetPath?: string) => {
      if (!activeItem?.filePath) {
        messageApi.warning(t('writing.selectItemFirst', '\u8bf7\u5148\u9009\u62e9\u5199\u4f5c\u5de5\u4f5c\u533a'))
        return
      }

      try {
        const outcome = await pasteClipboardEntriesIntoDirectory({
          selectedPath: targetPath || selectedPath,
          fallbackDir: activeItem.filePath,
          chooseConflictStrategy
        })

        if (outcome.status === 'empty') {
          messageApi.info(
            t('coding.clipboardEmpty', '\u526a\u8d34\u677f\u91cc\u6ca1\u6709\u53ef\u7c98\u8d34\u7684\u6587\u4ef6')
          )
          return
        }

        if (outcome.status !== 'pasted') {
          return
        }

        loadFileTree()
        messageApi.success(
          outcome.count > 1
            ? `${t('common.paste', '粘贴')} ${outcome.count} ${t('coding.filesCount', '个文件')}`
            : t('coding.pasteSuccess', '\u6587\u4ef6\u5df2\u7c98\u8d34')
        )
      } catch (error) {
        console.error('Failed to paste files:', error)
        messageApi.error(t('coding.pasteFailed', '\u7c98\u8d34\u6587\u4ef6\u5931\u8d25'))
      }
    },
    [activeItem?.filePath, selectedPath, chooseConflictStrategy, loadFileTree, t, messageApi]
  )

  const treeData = fileTree
  const emptyTreeContextMenuItems: NonNullable<MenuProps['items']> = activeItemPath
    ? [
        {
          key: 'importWord',
          label: t('writing.docx.importWord', '导入 Word 文档'),
          onClick: () => void handleImportWordDocument(activeItemPath)
        },
        { type: 'divider' },
        {
          key: 'newFile',
          label: t('coding.newFile', '新建文件'),
          onClick: () => {
            applySingleTreeSelection(activeItemPath)
            revealPathInTree(activeItemPath, { includeSelf: true })
            setNewFileIsFolder(false)
            setNewFileOpen(true)
          }
        },
        {
          key: 'newFolder',
          label: t('coding.newFolder', '新建文件夹'),
          onClick: () => {
            applySingleTreeSelection(activeItemPath)
            revealPathInTree(activeItemPath, { includeSelf: true })
            setNewFileIsFolder(true)
            setNewFileOpen(true)
          }
        },
        {
          key: 'openInExplorer',
          label: t('coding.openInExplorer', '在文件管理器中打开'),
          onClick: () => {
            window.api.file.showInFolder(activeItemPath)
          }
        },
        { type: 'divider' },
        {
          key: 'paste',
          label: t('common.paste', '粘贴'),
          onClick: () => void handlePasteIntoFileTree()
        }
      ]
    : [
        {
          key: 'importWord',
          label: t('writing.docx.importWord', '导入 Word 文档'),
          onClick: () => void handleImportWordDocument()
        },
        { type: 'divider' },
        {
          key: 'paste',
          label: t('common.paste', '粘贴'),
          onClick: () => void handlePasteIntoFileTree()
        }
      ]
  const shouldShowInitialWritingLoading =
    !hasShownInitialWritingContent &&
    (projectLoading ||
      writingItems === undefined ||
      initialWritingPresence === 'loading' ||
      (initialWritingPresence === 'hasItems' && (!activeItemId || !activeItem || !isFileTreeReady)))

  if (shouldShowInitialWritingLoading) {
    return <PageLoading />
  }

  return (
    <Container>
      <WritingPageOverlayTheme />
      {contextHolder}
      {pasteConflictDialog}
      <Splitter
        onResize={(sizes) => {
          if (chatCollapsed || !isChatPanelVisible) {
            return
          }
          const nextWidth = sizes.at(-1)
          if (typeof nextWidth === 'number' && nextWidth >= WRITING_CHAT_PANEL_MIN_WIDTH) {
            setChatPanelWidth(nextWidth)
          }
        }}>
        {/* Left: Writing Items + File Tree */}
        <Splitter.Panel defaultSize={240} min={180} max={400}>
          <LeftPanel>
            {/* Writing Items Header */}
            <ItemsHeader>
              <span>{t('writing.documents', '文档')}</span>
              <Space size={4}>
                <Dropdown
                  trigger={['click']}
                  menu={{
                    items: [
                      {
                        key: 'importWord',
                        label: t('writing.docx.importWord', '导入 Word 文档'),
                        onClick: () => void handleImportWordDocument()
                      },
                      { type: 'divider' },
                      {
                        key: 'newItem',
                        label: t('writing.newItem', '新建文档'),
                        onClick: () => setNewItemOpen(true)
                      }
                    ]
                  }}>
                  <Tooltip title={t('writing.newOrImport', '新建 / 导入')}>
                    <HeaderButton>
                      <Plus size={14} />
                    </HeaderButton>
                  </Tooltip>
                </Dropdown>
              </Space>
            </ItemsHeader>

            {/* Writing Items List */}
            <ItemsList>
              {writingItems?.map((item) => {
                const config = ITEM_TYPE_CONFIG[item.itemType]
                const Icon = config.icon
                const templateDisplayName = resolveLatexTemplateDisplayName(item.templateId, scannedTemplates)
                return (
                  <ItemCard key={item.id} $active={item.id === activeItemId} onClick={() => setActiveItemId(item.id)}>
                    <ItemInfo>
                      <Icon size={14} />
                      <ItemTextGroup>
                        <ItemTitleRow>
                          <ItemLabel>{t(`writing.${item.itemType}`, config.label)}</ItemLabel>
                          {primaryItemId === item.id && (
                            <PrimaryTag>{t('writing.primary', '\u4e3b\u6587\u6863')}</PrimaryTag>
                          )}
                        </ItemTitleRow>
                        <TemplateMetaRow>
                          <TemplateMetaContent>
                            <TemplateMetaName title={templateDisplayName}>{templateDisplayName}</TemplateMetaName>
                          </TemplateMetaContent>
                          <TemplateSwitchButton
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation()
                              openTemplateSwitchDialog({ item })
                            }}>
                            <ArrowsClockwise size={13} />
                            <span>{t('writing.switchTemplate', '切换模板')}</span>
                          </TemplateSwitchButton>
                        </TemplateMetaRow>
                      </ItemTextGroup>
                    </ItemInfo>
                    <ItemActions className="item-actions">
                      <Tooltip title={t('writing.setPrimary', '\u8bbe\u4e3a\u4e3b\u6587\u6863')}>
                        <ItemActionBtn
                          $active={primaryItemId === item.id}
                          onClick={(e) => {
                            e.stopPropagation()
                            handleSetPrimary(item.id)
                          }}
                          aria-pressed={primaryItemId === item.id}>
                          <Star size={12} fill={primaryItemId === item.id ? 'currentColor' : 'none'} />
                        </ItemActionBtn>
                      </Tooltip>
                      <Popconfirm
                        title={t('common.delete_confirm', '\u786e\u5b9a\u5220\u9664?')}
                        onConfirm={(e) => {
                          e?.stopPropagation()
                          handleDeleteItem(item.id)
                        }}
                        onCancel={(e) => e?.stopPropagation()}>
                        <ActionBtn onClick={(e) => e.stopPropagation()}>
                          <Trash size={12} />
                        </ActionBtn>
                      </Popconfirm>
                    </ItemActions>
                  </ItemCard>
                )
              })}
            </ItemsList>

            {/* File Tree */}
            <WorkspaceFilesSection
              ref={fileTreePanelRef}
              tabIndex={0}
              onMouseDownCapture={(event) => {
                if (!shouldFocusProjectExplorerPanel(event.target)) {
                  return
                }
                fileTreePanelRef.current?.focus()
              }}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
                  e.preventDefault()
                  void handlePasteIntoFileTree()
                }
              }}>
              <ProjectExplorerPane
                dataTour="writing-file-tree"
                actions={
                  <Space size={4}>
                    <Segmented
                      size="small"
                      value={explorerScope}
                      onChange={(value) => handleChangeExplorerScope(value as 'module' | 'project')}
                      options={[
                        {
                          label: (
                            <Tooltip title={t('writing.scope.writingHint', '仅显示当前一秒写作条目目录')}>
                              <span>{t('writing.scope.writing', '写作')}</span>
                            </Tooltip>
                          ),
                          value: 'module'
                        },
                        {
                          label: (
                            <Tooltip
                              title={t(
                                'writing.scope.fullProjectHint',
                                '显示完整工程，包括编程、写作、参考文献、报告和数据资产目录'
                              )}>
                              <span>{t('coding.scope.fullProject', '完整工程')}</span>
                            </Tooltip>
                          ),
                          value: 'project'
                        }
                      ]}
                    />
                    <Tooltip title={t('writing.docx.newWord', '新建 Word 文档')}>
                      <HeaderButton
                        onClick={() => {
                          setNewWordFileName('')
                          setNewWordOpen(true)
                        }}>
                        <FilePlus size={14} />
                      </HeaderButton>
                    </Tooltip>
                    <Tooltip title={t('writing.docx.importWord', '导入 Word 文档')}>
                      <HeaderButton onClick={() => void handleImportWordDocument()}>
                        <FileArrowUp size={14} />
                      </HeaderButton>
                    </Tooltip>
                    <Tooltip title={t('common.search', '搜索')}>
                      <HeaderButton
                        $active={showWorkspaceSearch}
                        onClick={() => setShowWorkspaceSearch((value) => !value)}>
                        <MagnifyingGlass size={14} />
                      </HeaderButton>
                    </Tooltip>
                    <Tooltip title={t('common.refresh', '\u5237\u65b0')}>
                      <HeaderButton onClick={() => void loadFileTree()}>
                        <ArrowsClockwise size={14} />
                      </HeaderButton>
                    </Tooltip>
                  </Space>
                }>
                {showWorkspaceSearch ? (
                  <SearchPanelContainer>
                    <WorkspaceSearchPanel
                      projectId={id || ''}
                      projectDataPath={project?.dataPath || ''}
                      fileTree={treeData}
                      onClose={() => setShowWorkspaceSearch(false)}
                      onOpenMatch={handleOpenWorkspaceSearchMatch}
                    />
                  </SearchPanelContainer>
                ) : treeData.length > 0 ? (
                  <TreeContainer>
                    <ProjectExplorerTree
                      selectionMode="multiple"
                      fileTree={treeData}
                      expandedKeys={expandedKeys}
                      selectedPaths={selectedPaths}
                      primarySelectedPath={selectedPath}
                      loadingPath={openingFilePath}
                      workspaceRoot={explorerRoot}
                      autoRevealPath={autoRevealPath}
                      getGitStatus={handleGetGitStatus}
                      onExpand={handleTreeExpand}
                      onSelect={(path, options) => {
                        void handleSelectPath(path, options)
                      }}
                      onOpen={(path) => {
                        void handleOpenFile(path, { pinned: true })
                      }}
                      onClearSelection={() => applySingleTreeSelection(null)}
                      onDelete={handleDeleteFile}
                      onRename={handleRenameFile}
                      onNewFile={(parentPath) => {
                        applySingleTreeSelection(parentPath)
                        revealPathInTree(parentPath, { includeSelf: true })
                        setNewFileIsFolder(false)
                        setNewFileOpen(true)
                      }}
                      onNewFolder={(parentPath) => {
                        applySingleTreeSelection(parentPath)
                        revealPathInTree(parentPath, { includeSelf: true })
                        setNewFileIsFolder(true)
                        setNewFileOpen(true)
                      }}
                      onOpenInExplorer={(path) => {
                        window.api.file.showInFolder(path)
                      }}
                      onPaste={(path) => {
                        void handlePasteIntoFileTree(path)
                      }}
                      onCopy={(paths) => {
                        void handleCopyFileTreeEntries(paths)
                      }}
                      getExtraBlankMenuItems={({ workspaceRoot }) => [
                        {
                          key: 'importWord',
                          label: t('writing.docx.importWord', '导入 Word 文档'),
                          onClick: () => void handleImportWordDocument(workspaceRoot || undefined)
                        }
                      ]}
                      getExtraNodeMenuItems={({ node }) => {
                        if (node.type === 'file' && isEIPaperPath(node.externalPath)) {
                          return [
                            {
                              key: 'convertEIPaperToDocx',
                              label: t('writing.eipaper.convertAndOpen', '自动转换为 DOCX 并打开'),
                              onClick: async () => {
                                try {
                                  const result = await window.api.writingDocx.migrateEIPaper({
                                    sourcePath: node.externalPath
                                  })
                                  await handleEIPaperMigrated(node.externalPath, result, { open: true })
                                  if (result.notesPath) {
                                    messageApi.warning(
                                      t('writing.eipaper.migrationNotes', '转换完成，但有部分内容写入了迁移报告')
                                    )
                                  } else {
                                    messageApi.success(
                                      t('writing.eipaper.conversionSucceeded', '转换成功，原 EIPaper 已保留')
                                    )
                                  }
                                } catch (error) {
                                  logger.error('Failed to migrate EIPaper from file tree menu', error as Error, {
                                    filePath: node.externalPath
                                  })
                                  messageApi.error(
                                    error instanceof Error
                                      ? error.message
                                      : t('writing.eipaper.conversionFailed', '转换失败')
                                  )
                                }
                              }
                            }
                          ]
                        }

                        const reviewableFileActions =
                          node.type === 'file'
                            ? [
                                {
                                  key: 'openFile',
                                  label: t('common.open', '打开'),
                                  onClick: () => void handleOpenFile(node.externalPath)
                                },
                                {
                                  key: 'addToChat',
                                  label: t('writing.menu.addToChat', '加入聊天'),
                                  onClick: () => {
                                    expandChatPanel()
                                    setTimeout(() => {
                                      chatPanelRef.current?.appendReference({ kind: 'file', path: node.externalPath })
                                    }, 100)
                                  }
                                },
                                {
                                  key: 'addToDataHub',
                                  label: t('writing.menu.addToDataHub', '添加到图表'),
                                  onClick: async () => {
                                    if (!id) return
                                    const firstLine = await getFirstLineContent(node.externalPath)
                                    addToDataHub({
                                      projectId: id,
                                      module: 'writing',
                                      filePath: node.externalPath,
                                      firstLineContent: firstLine,
                                      dispatch,
                                      navigate
                                    })
                                  }
                                },
                                {
                                  key: 'updateDataHub',
                                  label: t('writing.menu.updateDataHub', '更新图表'),
                                  onClick: async () => {
                                    if (!id) return
                                    const firstLine = await getFirstLineContent(node.externalPath)
                                    updateDataHub({
                                      projectId: id,
                                      module: 'writing',
                                      filePath: node.externalPath,
                                      firstLineContent: firstLine,
                                      dispatch,
                                      navigate
                                    })
                                  }
                                }
                              ]
                            : []

                        return [
                          ...(node.type === 'file' && getFileExtension(node.externalPath) === 'tex'
                            ? [
                                {
                                  key: 'switchTemplate',
                                  label: t('writing.switchTemplate', '切换模板'),
                                  onClick: () =>
                                    openTemplateSwitchDialog({
                                      sourceFileName: getFileName(node),
                                      sourceFilePath: node.externalPath
                                    })
                                },
                                { type: 'divider' as const }
                              ]
                            : []),
                          ...(node.type === 'folder'
                            ? [
                                {
                                  key: 'importWord',
                                  label: t('writing.docx.importWord', '导入 Word 文档'),
                                  onClick: () => void handleImportWordDocument(node.externalPath)
                                }
                              ]
                            : []),
                          ...reviewableFileActions,
                          ...buildGitFileMenuItems({
                            repoPath: project?.dataPath,
                            filePath: node.externalPath,
                            isFolder: node.type === 'folder',
                            gitStatus: handleGetGitStatus(node.externalPath),
                            t,
                            onChanged: bumpGitStatus
                          })
                        ]
                      }}
                      renderFileIcon={getFileIcon}
                    />
                  </TreeContainer>
                ) : (
                  <Dropdown
                    menu={{
                      items: emptyTreeContextMenuItems
                    }}
                    trigger={['contextMenu']}>
                    <EmptyTree>
                      <Empty
                        description={
                          project?.dataPath
                            ? t('writing.noFiles', '\u6682\u65e0\u6587\u4ef6')
                            : t('writing.setPathFirst', '\u8bf7\u5148\u8bbe\u7f6e\u9879\u76ee\u8def\u5f84')
                        }
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                      />
                    </EmptyTree>
                  </Dropdown>
                )}
                <FileTreeQuickActions>
                  <FileTreeQuickButton
                    type="button"
                    onClick={() => {
                      setNewWordFileName('')
                      setNewWordOpen(true)
                    }}>
                    <FilePlus size={14} />
                    <span>{t('writing.docx.newWordShort', '新建 Word')}</span>
                  </FileTreeQuickButton>
                  <FileTreeQuickButton type="button" onClick={() => void handleImportWordDocument()}>
                    <FileArrowUp size={14} />
                    <span>{t('writing.docx.importWordShort', '导入 Word')}</span>
                  </FileTreeQuickButton>
                </FileTreeQuickActions>
              </ProjectExplorerPane>
            </WorkspaceFilesSection>
          </LeftPanel>
        </Splitter.Panel>

        {/* Center: Editor */}
        <Splitter.Panel>
          <EditorPanel data-tour="writing-editor">
            {openFiles.length > 0 ? (
              <>
                <ProjectEditorTabs
                  openFiles={openFiles}
                  activeKey={activeFileId || undefined}
                  onChange={handleTabChange}
                  onCloseFile={handleCloseFile}
                  onCloseFiles={handleCloseFiles}
                  onLocateInTree={handleLocateFileInTree}
                  onPinFile={pinOpenFile}
                  onReorderFiles={reorderOpenFiles}
                  renderFileIcon={getFileIcon}
                  extraActions={
                    <HeaderActions>
                      {!activeFileIsEipaper && !activeFileIsDocx ? (
                        <Tooltip title={t('common.save', '保存')}>
                          <Button
                            type="text"
                            size="small"
                            icon={<FloppyDisk size={14} />}
                            onClick={() =>
                              activeFile && handleSave(editorRef.current?.getValue?.() ?? activeFile.content)
                            }
                            disabled={activeFileIsImage || !activeFile?.modified}
                          />
                        </Tooltip>
                      ) : null}
                      {activeFileIsTex && !activeFileIsImage ? (
                        <>
                          <Tooltip title={t('writing.compile', '编译并预览 PDF')}>
                            <Button
                              type="text"
                              size="small"
                              icon={<Play size={14} />}
                              loading={compiling}
                              onClick={handleCompile}
                            />
                          </Tooltip>
                          <Tooltip title={t('writing.clean', '\u6e05\u7406\u8f85\u52a9\u6587\u4ef6')}>
                            <Button type="text" size="small" icon={<Trash size={14} />} onClick={handleClean} />
                          </Tooltip>
                          <Tooltip title={t('writing.compileLog', '\u7f16\u8bd1\u65e5\u5fd7')}>
                            <Button
                              type={showLog ? 'primary' : 'text'}
                              size="small"
                              icon={<Terminal size={14} />}
                              onClick={() => setShowLog(!showLog)}
                            />
                          </Tooltip>
                          <Tooltip
                            title={
                              showPdfPreview
                                ? t('writing.hidePdf', '\u9690\u85cfPDF\u9884\u89c8')
                                : t('writing.showPdf', '\u663e\u793aPDF\u9884\u89c8')
                            }>
                            <Button
                              type={showPdfPreview ? 'text' : 'primary'}
                              size="small"
                              icon={showPdfPreview ? <EyeSlash size={14} /> : <Eye size={14} />}
                              onClick={() => setShowPdfPreview((prev) => !prev)}
                              disabled={!canShowPdfPreview}
                            />
                          </Tooltip>
                        </>
                      ) : null}
                      <Tooltip title={t('writing.aiAssistant', 'AI\u52a9\u624b')}>
                        <Button
                          type={showChat && !chatCollapsed ? 'primary' : 'default'}
                          size="small"
                          icon={<Sparkle size={14} />}
                          onClick={() => {
                            if (!showChat) {
                              expandChatPanel()
                              return
                            }
                            setChatCollapsed((value) => {
                              if (value) {
                                setChatPanelWidth((width) =>
                                  Math.max(width || WRITING_CHAT_PANEL_DEFAULT_WIDTH, WRITING_CHAT_PANEL_MIN_WIDTH)
                                )
                              }
                              return !value
                            })
                          }}
                        />
                      </Tooltip>
                    </HeaderActions>
                  }
                />
                <EditorContent style={{ flex: showLog ? '1 1 60%' : '1 1 100%' }}>
                  {openFiles.some((file) => getFileExtension(file.path) === 'docx') ? (
                    <DocxWorkbenchStack $visible={activeFileIsDocx}>
                      {openFiles
                        .filter((file) => getFileExtension(file.path) === 'docx')
                        .map((file) => {
                          const isActiveDocxFile = file.id === activeFileId
                          return (
                            <DocxWorkbenchLayer key={file.id} $active={isActiveDocxFile}>
                              <Suspense fallback={<PageLoading />}>
                                <WordDocxWorkbench
                                  active={isRouteActive && isActiveDocxFile}
                                  chatBusy={chatLoading}
                                  filePath={file.path}
                                  projectDataPath={project?.dataPath}
                                  onAppendChatInput={(text) => {
                                    expandChatPanel()
                                    setTimeout(() => {
                                      chatPanelRef.current?.appendToInput(text)
                                    }, 100)
                                  }}
                                  onAddChatReference={(reference) => {
                                    expandChatPanel()
                                    setTimeout(() => {
                                      chatPanelRef.current?.addSlashReference(reference as SlashReferenceIndexItem)
                                    }, 100)
                                  }}
                                  onAddChatImageAttachment={(attachment) => {
                                    expandChatPanel()
                                    setTimeout(() => {
                                      chatPanelRef.current?.addImageAttachment(attachment)
                                    }, 100)
                                  }}
                                  onPersist={async () => {
                                    markOpenFileModified(file.path, false)
                                  }}
                                  onContextChange={(context) => {
                                    if (file.id !== activeFileIdRef.current) {
                                      const activeTab = openFilesRef.current.find(
                                        (candidate) => candidate.id === activeFileIdRef.current
                                      )
                                      if (getFileExtension(activeTab?.path || '') === 'docx') return
                                    }
                                    setDocxContext(context)
                                  }}
                                  onDirtyChange={(dirty) => markOpenFileModified(file.path, dirty)}
                                  onQueueChatSend={(text, options) =>
                                    queueModuleChatSend(text, { includeCurrentContext: true, ...options })
                                  }
                                />
                              </Suspense>
                            </DocxWorkbenchLayer>
                          )
                        })}
                    </DocxWorkbenchStack>
                  ) : null}
                  {!activeFileIsDocx && activeFile && activeFileIsEipaper ? (
                    <Suspense fallback={<PageLoading />}>
                      <EIPaperMigrationPrompt
                        sourcePath={activeFile.path}
                        onClose={() => handleCloseFile(activeFile.id)}
                        onMigrated={(result, options) => handleEIPaperMigrated(activeFile.path, result, options)}
                      />
                    </Suspense>
                  ) : !activeFileIsDocx && activeFileIsImage && activeFile ? (
                    <ImageFilePreview name={activeFile.name} src={activeFile.url || toFileRenderUri(activeFile.path)} />
                  ) : !activeFileIsDocx && activeFile ? (
                    <Dropdown
                      trigger={['contextMenu']}
                      menu={{
                        items: [
                          {
                            key: 'addToChat',
                            label: '\u52a0\u5165\u804a\u5929',
                            onClick: () => {
                              const path = activeFile?.path || ''
                              const selection = editorRef.current?.getSelection?.()
                              expandChatPanel()
                              setTimeout(() => {
                                if (selection?.selectedText && selection.from !== selection.to) {
                                  chatPanelRef.current?.appendReference({
                                    kind: 'code',
                                    path,
                                    lineStart: selection.fromLine,
                                    lineEnd: selection.toLine,
                                    content: selection.selectedText
                                  })
                                } else {
                                  chatPanelRef.current?.appendReference({ kind: 'file', path })
                                }
                              }, 100)
                            }
                          },
                          {
                            key: 'rewriteQuality',
                            label: t('writing.latexRewrite.menuLabel', '去重复率/AI率'),
                            disabled: !activeFileIsTex,
                            onClick: openLatexRewriteDialog
                          },
                          { type: 'divider' },
                          {
                            key: 'addToDataHub',
                            label: '\u6dfb\u52a0\u5230\u56fe\u8868',
                            onClick: async () => {
                              if (!id || !activeFile) return
                              const cmEl = document.querySelector('.cm-editor')
                              const view = cmEl && (cmEl as any).cmView?.view
                              let lineNum: number | undefined
                              let selectedText = ''
                              if (view) {
                                const sel = view.state.selection.main
                                if (sel && sel.from !== sel.to) {
                                  lineNum = view.state.doc.lineAt(sel.from).number
                                  selectedText = view.state.sliceDoc(sel.from, sel.to)
                                }
                              }
                              const firstLine = await getFirstLineContent(activeFile.path)
                              addToDataHub({
                                projectId: id,
                                module: 'writing',
                                filePath: activeFile.path,
                                lineNumber: lineNum,
                                firstLineContent: firstLine,
                                selectedText,
                                dispatch,
                                navigate
                              })
                            }
                          },
                          {
                            key: 'updateDataHub',
                            label: '\u66f4\u65b0\u56fe\u8868',
                            onClick: async () => {
                              if (!id || !activeFile) return
                              const cmEl = document.querySelector('.cm-editor')
                              const view = cmEl && (cmEl as any).cmView?.view
                              let lineNum: number | undefined
                              let selectedText = ''
                              if (view) {
                                const sel = view.state.selection.main
                                if (sel && sel.from !== sel.to) {
                                  lineNum = view.state.doc.lineAt(sel.from).number
                                  selectedText = view.state.sliceDoc(sel.from, sel.to)
                                }
                              }
                              const firstLine = await getFirstLineContent(activeFile.path)
                              updateDataHub({
                                projectId: id,
                                module: 'writing',
                                filePath: activeFile.path,
                                lineNumber: lineNum,
                                firstLineContent: firstLine,
                                selectedText,
                                dispatch,
                                navigate
                              })
                            }
                          }
                        ]
                      }}>
                      <div style={{ height: '100%' }}>
                        <CodeEditor
                          ref={editorRef}
                          value={activeFile.content}
                          language="latex"
                          onSave={handleSave}
                          onChange={handleChange}
                          options={{ keymap: true, lineNumbers: true, searchKeymap: false }}
                          expanded={false}
                          height="100%"
                          style={{ height: '100%' }}
                        />
                      </div>
                    </Dropdown>
                  ) : null}
                </EditorContent>
                {showLog && (
                  <CompileLogPanel>
                    <CompileLogHeader>
                      <span>{t('writing.compileLog', '\u7f16\u8bd1\u65e5\u5fd7')}</span>
                      <Button type="text" size="small" icon={<X size={12} />} onClick={() => setShowLog(false)} />
                    </CompileLogHeader>
                    <CompileLogContent ref={compileLogRef}>
                      {compileLog || t('writing.compileToPdf', '编译以预览PDF')}
                    </CompileLogContent>
                  </CompileLogPanel>
                )}
              </>
            ) : (
              <EmptyEditor>
                {writingItems && writingItems.length === 0 ? (
                  <Empty
                    description={t(
                      'writing.emptyGuide',
                      '\u6682\u65e0\u6587\u6863\uff0c\u8bf7\u70b9\u51fb\u5de6\u4fa7 "+" \u65b0\u5efa\u6587\u6863\uff0c\u6216\u4f7f\u7528\u300c\u4e00\u79d2\u751f\u6210\u300d\u4ece\u5176\u4ed6\u6a21\u5757\u5feb\u901f\u751f\u6210\u6587\u6863'
                    )}
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                  />
                ) : preferredTexPath ? (
                  <EditorStarterCard>
                    <EditorStarterBadge>
                      {isPrimaryWritingItem
                        ? t('writing.primary', '\u4e3b\u6587\u6863')
                        : activeItemLabel || t('writing.documents', '文档')}
                    </EditorStarterBadge>
                    <EditorStarterTitle>
                      {isPrimaryWritingItem
                        ? t('writing.primaryDocReady', '\u4e3b\u6587\u7a3f\u5df2\u5c31\u7eea')
                        : t('writing.currentDocReady', '\u5f53\u524d\u6587\u7a3f\u5df2\u5c31\u7eea')}
                    </EditorStarterTitle>
                    <EditorStarterDescription>
                      {t(
                        'writing.editorStarterDescription',
                        '\u5df2\u8bc6\u522b\u5f53\u524d\u6587\u7a3f\u76ee\u5f55\u4e2d\u7684 LaTeX \u4e3b\u6587\u4ef6\u3002\u4f60\u53ef\u4ee5\u5148\u6253\u5f00\u6587\u7a3f\u7ee7\u7eed\u5199\u4f5c\uff0c\u518d\u901a\u8fc7\u4e0a\u65b9\u5de5\u5177\u680f\u4fdd\u5b58\u3001\u7f16\u8bd1\u5e76\u67e5\u770b PDF \u9884\u89c8\u3002'
                      )}
                    </EditorStarterDescription>
                    <EditorStarterFileRow>
                      <EditorStarterFileChip>
                        <FileCode size={14} />
                        <span>{preferredTexName}</span>
                      </EditorStarterFileChip>
                      {preferredPdfPath && (
                        <EditorStarterHint>
                          {t('writing.pdfReady', '\u5df2\u68c0\u6d4b\u5230 PDF \u9884\u89c8')}
                        </EditorStarterHint>
                      )}
                    </EditorStarterFileRow>
                    <EditorStarterActions>
                      <Button icon={<FileArrowUp size={14} />} onClick={() => void handleImportWordDocument()}>
                        {t('writing.docx.importWord', '导入 Word 文档')}
                      </Button>
                      <Button
                        type="primary"
                        icon={<FileText size={14} />}
                        onClick={() => void handleOpenFile(preferredTexPath)}>
                        {isPrimaryWritingItem
                          ? t('writing.openPrimaryDoc', '\u6253\u5f00\u4e3b\u6587\u7a3f')
                          : t('writing.openCurrentDoc', '\u6253\u5f00\u5f53\u524d\u6587\u7a3f')}
                      </Button>
                      {preferredPdfPath && (
                        <Button icon={<Eye size={14} />} onClick={() => void handleOpenFile(preferredPdfPath)}>
                          {t('writing.openPdfPreview', '\u67e5\u770b PDF \u9884\u89c8')}
                        </Button>
                      )}
                    </EditorStarterActions>
                    <EditorStarterTips>
                      <li>
                        {t(
                          'writing.editorStarterTipGenerate',
                          '\u70b9\u4e0a\u65b9\u300c\u4e00\u79d2\u751f\u6210\u300d\uff0c\u53ef\u4ece\u7075\u611f\u3001\u7f16\u7a0b\u3001\u62a5\u544a\u7b49\u6a21\u5757\u7ee7\u7eed\u751f\u6210\u6216\u8865\u5168\u6587\u7a3f\u5185\u5bb9\u3002'
                        )}
                      </li>
                      <li>
                        {t(
                          'writing.editorStarterTipChat',
                          '\u53f3\u4fa7 AI \u5199\u4f5c\u52a9\u624b\u9002\u5408\u6da6\u8272\u6bb5\u843d\u3001\u6269\u5199\u7ae0\u8282\u3001\u751f\u6210\u6458\u8981\u548c\u68c0\u67e5\u5f15\u7528\u3002'
                        )}
                      </li>
                      {!preferredPdfPath && (
                        <li>
                          {t('writing.editorStarterTipPdf', '打开文稿后可用上方工具栏编译，并在右侧查看 PDF 预览。')}
                        </li>
                      )}
                    </EditorStarterTips>
                  </EditorStarterCard>
                ) : (
                  <EditorStarterCard>
                    <EditorStarterBadge>{activeItemLabel || t('writing.documents', '文档')}</EditorStarterBadge>
                    <EditorStarterTitle>
                      {t('writing.noEditableTex', '当前文稿目录里还没有可编辑的 .tex 文件')}
                    </EditorStarterTitle>
                    <EditorStarterDescription>
                      {t(
                        'writing.noEditableTexDescription',
                        '\u5efa\u8bae\u5148\u5728\u5de6\u4fa7\u65b0\u5efa .tex \u6587\u4ef6\uff0c\u6216\u76f4\u63a5\u5e94\u7528\u671f\u520a\u6a21\u677f\u751f\u6210\u6587\u7a3f\u9aa8\u67b6\uff0c\u518d\u7ee7\u7eed\u8fdb\u884c LaTeX \u5199\u4f5c\u4e0e PDF \u9884\u89c8\u3002'
                      )}
                    </EditorStarterDescription>
                    <EditorStarterActions>
                      <Button icon={<FileArrowUp size={14} />} onClick={() => void handleImportWordDocument()}>
                        {t('writing.docx.importWord', '导入 Word 文档')}
                      </Button>
                      <Button
                        type="primary"
                        icon={<FilePlus size={14} />}
                        onClick={() => {
                          setNewFileIsFolder(false)
                          setNewFileOpen(true)
                        }}>
                        {t('coding.newFile', '新建文件')}
                      </Button>
                      <Button icon={<Layout size={14} />} onClick={() => openTemplateSwitchDialog()}>
                        {t('writing.switchTemplate', '切换模板')}
                      </Button>
                    </EditorStarterActions>
                    <EditorStarterTips>
                      <li>
                        {t(
                          'writing.noEditableTexTipGenerate',
                          '\u5982\u679c\u4f60\u5df2\u7ecf\u5728\u5176\u4ed6\u6a21\u5757\u6574\u7406\u597d\u4e86\u5185\u5bb9\uff0c\u4e5f\u53ef\u4ee5\u70b9\u4e0a\u65b9\u300c\u4e00\u79d2\u751f\u6210\u300d\u76f4\u63a5\u751f\u6210\u5f53\u524d\u6587\u7a3f\u3002'
                        )}
                      </li>
                    </EditorStarterTips>
                  </EditorStarterCard>
                )}
              </EmptyEditor>
            )}
          </EditorPanel>
        </Splitter.Panel>

        {/* Right: PDF Preview */}
        {isPdfPanelVisible && (
          <Splitter.Panel defaultSize="35%" min={200}>
            <RightPanel data-tour="writing-preview">
              {pdfUrl ? (
                <PdfPreview
                  key={pdfUrl}
                  fileUrl={pdfUrl}
                  onPageClick={handlePdfPreviewClick}
                  onSelectionSync={syncPdfPreviewToEditor}
                  onViewportSync={handlePdfViewportSync}
                  annotations={currentPdfAnnotations}
                  aiChanges={currentPdfAiChanges}
                  onAddAnnotation={handleAddPdfAnnotation}
                  onAddAnnotationComment={handleAddPdfAnnotationComment}
                  onUpdateAnnotationComment={handleUpdatePdfAnnotationComment}
                  onDeleteAnnotationComment={handleDeletePdfAnnotationComment}
                  onDeleteAiChange={handleDeletePdfAiChange}
                  onApplyAnnotations={handleApplyPdfAnnotations}
                  applyAnnotationsDisabled={currentPdfAnnotations.some(
                    (annotation) => annotation.applyState === 'applying'
                  )}
                  showZoomUsageHint
                  selectionActionLabel={t('writing.menu.addToChat', '加入聊天')}
                  onSelectionAction={handlePdfSelectionAddToChat}
                  showStandaloneButton
                  onOpenStandalone={handleOpenPdfPreviewWindow}
                  standaloneOpenTooltip={t('writing.pdf.openStandalone', '独立窗口打开')}
                  onClose={() => setShowPdfPreview(false)}
                  closeTooltip={t('writing.pdf.closePreview', '关闭 PDF 预览')}
                />
              ) : (
                <EmptyPanel>
                  <Empty
                    description={
                      <PdfPreviewEmptyDescription>
                        <strong>{t('writing.pdfPreviewEmptyTitle', '这里会显示编译后的 PDF 预览')}</strong>
                        <span>
                          {t(
                            'writing.pdfPreviewEmptyHint',
                            '点击上方工具栏中的「▶ 编译并预览 PDF」按钮，即可在这里查看结果。'
                          )}
                        </span>
                      </PdfPreviewEmptyDescription>
                    }
                    image={<EmptyStateIllustration name="writing" height={96} />}
                    styles={{ image: { height: 'auto', display: 'flex', justifyContent: 'center' } }}
                  />
                </EmptyPanel>
              )}
            </RightPanel>
          </Splitter.Panel>
        )}

        {/* AI Chat Panel (conditionally shown) */}
        {isChatPanelVisible && (
          <Splitter.Panel
            defaultSize={chatCollapsed ? MODULE_CHAT_COLLAPSED_WIDTH : chatPanelWidth}
            min={chatCollapsed ? MODULE_CHAT_COLLAPSED_WIDTH : WRITING_CHAT_PANEL_MIN_WIDTH}
            max={chatCollapsed ? MODULE_CHAT_COLLAPSED_WIDTH : '45%'}
            resizable={!chatCollapsed}
            size={chatCollapsed ? MODULE_CHAT_COLLAPSED_WIDTH : chatPanelWidth}>
            <ModuleChatPanel
              onActiveSessionIdChange={(sessionId) => {
                activeChatSessionIdRef.current = sessionId
              }}
              onBusyChange={setChatLoading}
              onAssistantTurnSettled={(payload) => {
                void handleAssistantTurnSettled(payload)
              }}
              onOpenCodeReviewFile={handleOpenCodeReviewFile}
              ref={chatPanelRef}
              projectId={projectId}
              moduleType="writing"
              data-tour="writing-ai-chat"
              onClose={() => {
                setShowChat(false)
                setChatCollapsed(true)
              }}
              collapsed={chatCollapsed}
              onCollapsedChange={(nextCollapsed) => {
                if (!nextCollapsed) {
                  setChatPanelWidth((width) =>
                    Math.max(width || WRITING_CHAT_PANEL_DEFAULT_WIDTH, WRITING_CHAT_PANEL_MIN_WIDTH)
                  )
                }
                setChatCollapsed(nextCollapsed)
              }}
              selectedContext={
                activeFileIsDocx
                  ? docxContext?.selectedContext
                  : activeFile
                    ? [{ id: activeFile.id, label: activeFile.name, type: 'file' as const }]
                    : undefined
              }
              selectedContextTitle={
                activeFileIsDocx ? docxContext?.selectedContextTitle : t('writing.currentFile', '当前文件')
              }
              contextPromptBuilder={writingContextPromptBuilder}
              defaultSelectedSkills={writingDefaultSelectedSkills}
              extraInputToolbarLeft={<DataHubImageModeToggle disabled={chatLoading} />}
              chatMode={chatMode}
              onChatModeChange={setChatMode}
              crossGenerateSlot={
                <CrossGenerateButton
                  targetModule="writing"
                  projectId={projectId}
                  onGenerate={handleCrossGenerate}
                  disabled={chatLoading}
                  tourId="writing-cross-generate-btn"
                />
              }
            />
          </Splitter.Panel>
        )}
      </Splitter>

      <Modal
        title={t('writing.latexRewrite.title', '去重复率/AI率')}
        open={latexRewriteDialog.open}
        okText={t('common.confirm', '确定')}
        cancelText={t('common.cancel', '取消')}
        width={540}
        onCancel={() => setLatexRewriteDialog({ open: false })}
        onOk={() => void sendLatexRewriteRequest()}>
        <LatexRewriteDialogBody>
          <LatexRewriteHint>
            {latexRewriteDialog.selection
              ? t('writing.latexRewrite.scope', '将处理 {{range}} 的选中文本。', {
                  range: `${latexRewriteDialog.selection.fileName}:L${latexRewriteDialog.selection.fromLine}${
                    latexRewriteDialog.selection.fromLine === latexRewriteDialog.selection.toLine
                      ? ''
                      : `-L${latexRewriteDialog.selection.toLine}`
                  }`
                })
              : t('writing.latexRewrite.scopeNone', '请选择要处理的目标。')}
          </LatexRewriteHint>
          <LatexRewriteSection>
            <LatexRewriteBlockLabel>{t('writing.latexRewrite.intensity', '处理程度')}</LatexRewriteBlockLabel>
            <LatexRewriteModeGrid>
              {[
                {
                  label: t('writing.latexRewrite.intensityLight', '轻度'),
                  value: 'light' as const,
                  desc: t('writing.latexRewrite.intensityLightDesc', '微调措辞')
                },
                {
                  label: t('writing.latexRewrite.intensityMedium', '中度'),
                  value: 'medium' as const,
                  desc: t('writing.latexRewrite.intensityMediumDesc', '句式重组')
                },
                {
                  label: t('writing.latexRewrite.intensityDeep', '重度'),
                  value: 'deep' as const,
                  desc: t('writing.latexRewrite.intensityDeepDesc', '深度改写')
                }
              ].map((item) => (
                <LatexRewriteModeOptionButton
                  key={item.value}
                  type="button"
                  $active={latexRewriteMode === item.value}
                  onClick={() => setLatexRewriteMode(item.value)}>
                  <span>{item.label}</span>
                  <small>{item.desc}</small>
                </LatexRewriteModeOptionButton>
              ))}
            </LatexRewriteModeGrid>
          </LatexRewriteSection>
          <LatexRewriteSection>
            <LatexRewriteBlockLabel>
              {t('writing.latexRewrite.targetKinds', '处理目标（可多选）')}
            </LatexRewriteBlockLabel>
            <LatexRewriteTargetToggleGrid>
              <LatexRewriteTargetButton
                type="button"
                $active={latexRewriteKinds.includes('ai_rate')}
                onClick={() => {
                  setLatexRewriteKinds((current) =>
                    current.includes('ai_rate') ? current.filter((kind) => kind !== 'ai_rate') : [...current, 'ai_rate']
                  )
                }}>
                <Check size={14} />
                <span>{t('writing.latexRewrite.reduceAi', '降AI率')}</span>
              </LatexRewriteTargetButton>
              <LatexRewriteTargetButton
                type="button"
                $active={latexRewriteKinds.includes('plagiarism')}
                onClick={() => {
                  setLatexRewriteKinds((current) =>
                    current.includes('plagiarism')
                      ? current.filter((kind) => kind !== 'plagiarism')
                      : [...current, 'plagiarism']
                  )
                }}>
                <Check size={14} />
                <span>{t('writing.latexRewrite.reducePlagiarism', '降重复率')}</span>
              </LatexRewriteTargetButton>
            </LatexRewriteTargetToggleGrid>
          </LatexRewriteSection>
          {latexRewriteDialog.selection ? (
            <LatexRewriteSection>
              <LatexRewriteBlockLabel>{t('writing.latexRewrite.selectionPreview', '选区预览')}</LatexRewriteBlockLabel>
              <LatexRewritePreview>
                {compactLatexSelectionPreview(latexRewriteDialog.selection.selectedText)}
              </LatexRewritePreview>
            </LatexRewriteSection>
          ) : null}
          <LatexRewriteSection>
            <LatexRewriteBlockLabel>{t('writing.latexRewrite.notes', '备注')}</LatexRewriteBlockLabel>
            <Input.TextArea
              value={latexRewriteNotes}
              onChange={(event) => setLatexRewriteNotes(event.target.value)}
              placeholder={t('writing.latexRewrite.notesPlaceholder', '可补充处理要求')}
              autoSize={{ minRows: 3, maxRows: 6 }}
            />
          </LatexRewriteSection>
        </LatexRewriteDialogBody>
      </Modal>

      {/* New Item Modal */}
      <Modal
        title={t('writing.newItem', '新建文档')}
        open={newItemOpen}
        onOk={handleCreateItem}
        onCancel={() => {
          setNewItemOpen(false)
        }}
        width={560}>
        <Form form={form} layout="vertical">
          <Form.Item
            name="itemType"
            label={t('writing.itemType', '文档类型')}
            rules={[{ required: true }]}
            initialValue="main">
            <Select
              options={[
                { label: t('writing.main', 'Main Paper'), value: 'main' },
                { label: t('writing.cover_letter', 'Cover Letter'), value: 'cover_letter' },
                { label: t('writing.response', 'Response Letter'), value: 'response' },
                { label: t('writing.supplementary', 'Supplementary'), value: 'supplementary' }
              ]}
            />
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(prev, cur) => prev.itemType !== cur.itemType}>
            {({ getFieldValue }) =>
              getFieldValue('itemType') === 'main' ? (
                <Form.Item name="templateId" label={t('writing.template', '模板')}>
                  <Select
                    showSearch
                    filterOption={(input, option) => (option?.label ?? '').toLowerCase().includes(input.toLowerCase())}
                    placeholder={t('writing.searchTemplate', '搜索模板...')}
                    loading={scanningTemplates}
                    options={latexTemplateSelectOptions}
                  />
                </Form.Item>
              ) : (
                <div style={{ fontSize: 12, color: 'var(--color-text-3)', marginBottom: 16 }}>
                  {t('writing.autoTemplate', '将自动使用对应类型的专用模板')}
                </div>
              )
            }
          </Form.Item>
          <div style={{ fontSize: 12, color: 'var(--color-text-3)' }}>
            {t('writing.templateNote', '创建后仍可切换模板；确认后会交给右侧 AI 助手迁移并尝试编译验证。')}
          </div>
        </Form>
      </Modal>

      {/* Template Switch Modal */}
      <Modal
        title={t('writing.switchTemplate', '切换模板')}
        open={templateSwitchDialog.open}
        onOk={() => void handleSubmitTemplateSwitch()}
        onCancel={() => {
          setTemplateSwitchDialog({ open: false })
          templateSwitchForm.resetFields()
        }}
        width={560}>
        <Form form={templateSwitchForm} layout="vertical">
          <div style={{ color: 'var(--color-text-3)', fontSize: 12, marginBottom: 12 }}>
            {t(
              'writing.templateSwitchAiHint',
              '确认后会把模板切换任务发送给右侧 AI 助手，由它调用写作工具完成迁移和编译验证。'
            )}
          </div>
          {templateSwitchDialog.sourceFilePath ? (
            <div style={{ color: 'var(--color-text-2)', fontSize: 12, marginBottom: 12 }}>
              {t('writing.templateTargetFile', '目标文件')}：{templateSwitchDialog.sourceFilePath}
            </div>
          ) : null}
          <Form.Item
            name="templateId"
            label={t('writing.template', '模板')}
            rules={[{ required: true, message: t('writing.selectTemplate', '请选择模板') }]}>
            <Select
              showSearch
              filterOption={(input, option) => (option?.label ?? '').toLowerCase().includes(input.toLowerCase())}
              loading={scanningTemplates}
              options={latexTemplateSelectOptions}
              placeholder={t('writing.searchTemplate', '搜索模板...')}
            />
          </Form.Item>
          <Button icon={<FileArrowUp size={14} />} onClick={() => void handleUploadTemplateArchive()}>
            {t('writing.uploadTemplateZip', '上传模板（zip）')}
          </Button>
        </Form>
      </Modal>

      {/* New File/Folder Modal */}
      <Modal
        title={newFileIsFolder ? t('coding.newFolder', '新建文件夹') : t('coding.newFile', '新建文件')}
        open={newFileOpen}
        onOk={handleCreateFile}
        onCancel={() => {
          setNewFileOpen(false)
          setNewFileName('')
        }}>
        <Input
          placeholder={newFileIsFolder ? 'folder_name' : 'filename.tex'}
          value={newFileName}
          onChange={(e) => setNewFileName(e.target.value)}
          onPressEnter={handleCreateFile}
        />
      </Modal>

      <Modal
        title={t('writing.docx.newWord', '新建 Word 文档')}
        open={newWordOpen}
        okText={t('common.create', '创建')}
        cancelText={t('common.cancel', '取消')}
        onOk={() => void handleCreateWordDocument()}
        onCancel={() => {
          setNewWordOpen(false)
          setNewWordFileName('')
        }}>
        <Input
          addonAfter=".docx"
          placeholder={t('writing.docx.newWordPlaceholder', '例如：论文初稿')}
          value={newWordFileName}
          // 后缀固定为 .docx（addonAfter 展示、不可编辑）；用户即使粘进 .doc/.docx 也自动去掉，只保留文件名主体
          onChange={(event) => setNewWordFileName(event.target.value.replace(/\.docx?$/i, ''))}
          onPressEnter={() => void handleCreateWordDocument()}
          autoFocus
        />
      </Modal>
    </Container>
  )
}

// File tree component (same pattern as CodingPage)
// Styled components
const WritingPageOverlayTheme = createGlobalStyle`
  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS}.ant-modal-confirm .ant-modal-content,
  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS} .ant-modal-confirm .ant-modal-content {
    border: 1px solid rgba(148, 163, 184, 0.2);
    border-radius: 18px;
    background:
      linear-gradient(
        180deg,
        color-mix(in srgb, var(--color-background-soft) 94%, rgba(255, 255, 255, 0.04) 6%) 0%,
        color-mix(in srgb, var(--color-background) 92%, rgba(255, 255, 255, 0.03) 8%) 100%
      ) !important;
    box-shadow:
      0 24px 64px rgba(0, 0, 0, 0.42),
      inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-title,
  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-title {
    color: rgba(248, 250, 252, 0.96);
  }

  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-content,
  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-content {
    color: rgba(226, 232, 240, 0.84);
  }

  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-body .anticon,
  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-body .anticon {
    color: #fbbf24;
  }

  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary),
  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary) {
    color: rgba(226, 232, 240, 0.9);
    border-color: rgba(148, 163, 184, 0.24);
    background: rgba(15, 23, 42, 0.84);
  }

  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary):hover,
  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary):hover {
    color: #f8fafc;
    border-color: rgba(148, 163, 184, 0.34);
    background: rgba(30, 41, 59, 0.96);
  }

  .${TEX_SETUP_MODAL_ROOT_CLASS}.ant-modal-confirm .ant-modal-content,
  .${TEX_SETUP_MODAL_ROOT_CLASS} .ant-modal-confirm .ant-modal-content {
    border-radius: 18px;
  }

  .${TEX_SETUP_MODAL_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-paragraph,
  .${TEX_SETUP_MODAL_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-paragraph {
    max-width: none;
  }

  .${TEX_SETUP_MODAL_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-content,
  .${TEX_SETUP_MODAL_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-content {
    margin-top: 10px;
  }

  .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-content {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-intro {
    font-size: 13px;
    line-height: 22px;
    color: var(--color-text-2);
  }

  .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-actions {
    display: grid;
    gap: 10px;
  }

  .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-card {
    border: 1px solid var(--color-border);
    border-radius: 14px;
    padding: 14px;
    background: var(--color-background-soft);
  }

  .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-card-primary {
    border-color: color-mix(in srgb, var(--color-primary) 26%, var(--color-border) 74%);
    background:
      linear-gradient(
        180deg,
        color-mix(in srgb, var(--color-primary-bg) 74%, var(--color-background) 26%) 0%,
        color-mix(in srgb, var(--color-primary-bg) 48%, var(--color-background-soft) 52%) 100%
      );
  }

  .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-card-head {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    margin-bottom: 12px;
  }

  .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-card-icon {
    width: 34px;
    height: 34px;
    border-radius: 10px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    background: rgba(255, 255, 255, 0.92);
    color: var(--color-primary);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.6);
  }

  .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-card-icon-secondary {
    background: var(--color-background);
    color: var(--color-text-2);
    box-shadow: none;
  }

  .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-card-meta {
    min-width: 0;
  }

  .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-card-title {
    font-size: 14px;
    font-weight: 600;
    line-height: 22px;
    color: var(--color-text-1);
  }

  .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-card-description {
    margin-top: 2px;
    font-size: 12px;
    line-height: 20px;
    color: var(--color-text-2);
  }

  .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-note {
    font-size: 12px;
    line-height: 20px;
    color: var(--color-text-3);
  }

  .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-ignore {
    display: flex;
    justify-content: flex-end;
    margin-top: -2px;
  }

  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS}.ant-modal-confirm .ant-modal-content,
  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .ant-modal-confirm .ant-modal-content {
    border: 1px solid rgba(148, 163, 184, 0.2);
    border-radius: 18px;
    background:
      linear-gradient(
        180deg,
        color-mix(in srgb, var(--color-background-soft) 94%, rgba(255, 255, 255, 0.04) 6%) 0%,
        color-mix(in srgb, var(--color-background) 92%, rgba(255, 255, 255, 0.03) 8%) 100%
      ) !important;
    box-shadow:
      0 24px 64px rgba(0, 0, 0, 0.42),
      inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-title,
  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-title {
    color: rgba(248, 250, 252, 0.96);
  }

  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-content,
  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-content {
    color: rgba(226, 232, 240, 0.84);
  }

  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-body .anticon,
  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-body .anticon {
    color: var(--color-primary);
  }

  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS}.ant-modal-confirm .ant-modal-close,
  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .ant-modal-confirm .ant-modal-close {
    color: rgba(203, 213, 225, 0.76);
  }

  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS}.ant-modal-confirm .ant-modal-close:hover,
  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .ant-modal-confirm .ant-modal-close:hover {
    color: #f8fafc;
    background: rgba(255, 255, 255, 0.06);
  }

  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-content .ant-btn:not(.ant-btn-primary),
  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-content .ant-btn:not(.ant-btn-primary),
  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary),
  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary) {
    color: rgba(226, 232, 240, 0.9);
    border-color: rgba(148, 163, 184, 0.24);
    background: rgba(15, 23, 42, 0.84);
  }

  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-content .ant-btn:not(.ant-btn-primary):hover,
  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-content .ant-btn:not(.ant-btn-primary):hover,
  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary):hover,
  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary):hover {
    color: #f8fafc;
    border-color: rgba(148, 163, 184, 0.34);
    background: rgba(30, 41, 59, 0.96);
  }

  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-card {
    border-color: rgba(148, 163, 184, 0.18);
    background: rgba(15, 23, 42, 0.54);
  }

  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-card-primary {
    border-color: rgba(96, 165, 250, 0.3);
    background:
      linear-gradient(
        180deg,
        color-mix(in srgb, var(--color-primary-bg) 68%, rgba(15, 23, 42, 0.94) 32%) 0%,
        color-mix(in srgb, var(--color-primary-bg) 40%, rgba(15, 23, 42, 0.92) 60%) 100%
      );
  }

  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-card-icon {
    background: rgba(255, 255, 255, 0.08);
    color: #93c5fd;
    box-shadow: none;
  }

  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-card-icon-secondary {
    background: rgba(255, 255, 255, 0.06);
    color: rgba(226, 232, 240, 0.82);
  }

  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-intro {
    color: rgba(226, 232, 240, 0.82);
  }

  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-card-title {
    color: rgba(248, 250, 252, 0.96);
  }

  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-card-description {
    color: rgba(226, 232, 240, 0.76);
  }

  body[theme-mode='dark'] .${TEX_SETUP_MODAL_ROOT_CLASS} .tex-setup-modal-note {
    color: rgba(203, 213, 225, 0.72);
  }
`

const Container = styled.div`
  display: flex;
  flex: 1;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
`

const LeftPanel = styled.div`
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--color-background);
  border-right: 0.5px solid var(--color-border);
`

const ItemsHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 12px;
  font-size: 12px;
  font-weight: 600;
  border-bottom: 0.5px solid var(--color-border);
  color: var(--color-text-2);
`

const HeaderButton = styled.button<{ $active?: boolean }>`
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 4px;
  background: ${({ $active }) => ($active ? 'var(--color-primary-bg)' : 'transparent')};
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text-3)')};
  cursor: pointer;
  &:hover {
    background: var(--color-background-soft);
    color: var(--color-text);
  }
`

const ItemsList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px;
  border-bottom: 0.5px solid var(--color-border);
`

const WorkspaceFilesSection = styled.div`
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;

  &:focus {
    outline: none;
  }
`

const ItemCard = styled.div<{ $active: boolean }>`
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 56px 10px 10px;
  border-radius: 6px;
  cursor: pointer;
  background: ${({ $active }) => ($active ? 'var(--color-primary-bg)' : 'transparent')};
  border: 1px solid ${({ $active }) => ($active ? 'var(--color-primary)' : 'transparent')};
  &:hover,
  &:focus-within {
    background: ${({ $active }) => ($active ? 'var(--color-primary-bg)' : 'var(--color-background-soft)')};

    .item-actions {
      opacity: 1;
      pointer-events: auto;
    }
  }
`

const ItemInfo = styled.div`
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
  font-size: 12px;
`

const ItemTextGroup = styled.div`
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 8px;
`

const ItemTitleRow = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex-wrap: wrap;
`

const ItemLabel = styled.span`
  font-size: 12px;
  font-weight: 500;
`

const PrimaryTag = styled.span`
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  line-height: 1.4;
  color: var(--color-primary);
  background: var(--color-primary-bg);
  border: 1px solid var(--color-primary);
`

const TemplateMetaRow = styled.div`
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  min-width: 0;
`

const TemplateMetaContent = styled.div`
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  width: 100%;
  min-width: 0;
`

const TemplateMetaName = styled.strong`
  display: block;
  width: 100%;
  max-width: 100%;
  font-size: 14px;
  line-height: 1.4;
  color: var(--color-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  word-break: normal;
`

const TemplateSwitchButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex-shrink: 0;
  align-self: flex-start;
  min-height: 28px;
  padding: 0 10px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 34%, var(--color-border) 66%);
  border-radius: 8px;
  background: var(--color-background);
  cursor: pointer;
  font-size: 11px;
  font-weight: 600;
  color: var(--color-primary);
  white-space: nowrap;
  transition:
    border-color 0.15s ease,
    background 0.15s ease,
    color 0.15s ease;

  &:hover {
    border-color: color-mix(in srgb, var(--color-primary) 58%, var(--color-border) 42%);
    background: color-mix(in srgb, var(--color-primary-bg) 52%, var(--color-background) 48%);
    color: color-mix(in srgb, var(--color-primary) 82%, var(--color-text) 18%);
  }

  &:focus-visible {
    outline: none;
    border-color: color-mix(in srgb, var(--color-primary) 72%, var(--color-border) 28%);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 18%, transparent);
  }
`

const ItemActions = styled.div`
  position: absolute;
  top: 10px;
  right: 10px;
  display: flex;
  gap: 4px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.15s;
`

const ItemActionBtn = styled.button<{ $active?: boolean }>`
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text-3)')};
  cursor: pointer;
  &:hover {
    background: var(--color-background-soft);
    color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text)')};
  }
`

const ActionBtn = styled.button`
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--color-text-3);
  cursor: pointer;
  &:hover {
    background: var(--color-error);
    color: white;
  }
`

const TreeContainer = styled.div`
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 4px;
  .ant-tree {
    background: transparent;
  }
`

const FileTreeQuickActions = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
  flex-shrink: 0;
  padding: 8px;
  border-top: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-background) 92%, var(--color-background-soft) 8%);
`

const FileTreeQuickButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 0;
  min-height: 30px;
  padding: 0 10px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 32%, var(--color-border) 68%);
  border-radius: 6px;
  background: var(--color-background);
  color: var(--color-primary);
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  transition:
    border-color 0.15s ease,
    background 0.15s ease,
    color 0.15s ease;

  span {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &:hover {
    border-color: color-mix(in srgb, var(--color-primary) 58%, var(--color-border) 42%);
    background: color-mix(in srgb, var(--color-primary-bg) 58%, var(--color-background) 42%);
    color: color-mix(in srgb, var(--color-primary) 86%, var(--color-text) 14%);
  }

  &:focus-visible {
    outline: none;
    border-color: color-mix(in srgb, var(--color-primary) 72%, var(--color-border) 28%);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 18%, transparent);
  }
`

const SearchPanelContainer = styled.div`
  flex: 1;
  min-height: 0;
  overflow: hidden;
`

const EmptyTree = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  padding: 20px;
`

const EditorPanel = styled.div`
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
`

const HeaderActions = styled.div`
  display: flex;
  gap: 2px;
  align-items: center;
  padding-right: 8px;
`

const EditorContent = styled.div`
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  .code-editor {
    height: 100%;
  }
`

const DocxWorkbenchStack = styled.div<{ $visible: boolean }>`
  position: absolute;
  inset: 0;
  z-index: ${({ $visible }) => ($visible ? 2 : 0)};
  overflow: hidden;
  visibility: ${({ $visible }) => ($visible ? 'visible' : 'hidden')};
  pointer-events: ${({ $visible }) => ($visible ? 'auto' : 'none')};
  opacity: ${({ $visible }) => ($visible ? 1 : 0)};
`

const DocxWorkbenchLayer = styled.div<{ $active: boolean }>`
  position: absolute;
  inset: 0;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  visibility: ${({ $active }) => ($active ? 'visible' : 'hidden')};
  pointer-events: ${({ $active }) => ($active ? 'auto' : 'none')};
  opacity: ${({ $active }) => ($active ? 1 : 0)};
`

const LatexRewriteDialogBody = styled.div`
  display: flex;
  flex-direction: column;
  gap: 16px;
`

const LatexRewriteHint = styled.div`
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--color-background-soft);
  color: var(--color-text-2);
  font-size: 13px;
  line-height: 1.6;
`

const LatexRewriteSection = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
`

const LatexRewriteBlockLabel = styled.div`
  font-size: 12px;
  font-weight: 600;
  color: var(--color-text-2);
`

const LatexRewriteModeGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
`

const LatexRewriteModeOptionButton = styled.button<{ $active: boolean }>`
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  min-width: 0;
  min-height: 58px;
  padding: 9px 10px;
  border: 1px solid ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-border)')};
  border-radius: 8px;
  background: ${({ $active }) => ($active ? 'var(--color-primary-bg)' : 'var(--color-background)')};
  color: var(--color-text);
  cursor: pointer;
  text-align: left;

  span {
    font-size: 13px;
    font-weight: 600;
  }

  small {
    color: var(--color-text-3);
    font-size: 11px;
    line-height: 1.3;
  }
`

const LatexRewriteTargetToggleGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
`

const LatexRewriteTargetButton = styled.button<{ $active: boolean }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 34px;
  padding: 6px 10px;
  border: 1px solid ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-border)')};
  border-radius: 8px;
  background: ${({ $active }) => ($active ? 'var(--color-primary-bg)' : 'var(--color-background)')};
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text-2)')};
  cursor: pointer;
  font-size: 13px;
  font-weight: 600;

  svg {
    opacity: ${({ $active }) => ($active ? 1 : 0.25)};
  }
`

const LatexRewritePreview = styled.pre`
  max-height: 120px;
  margin: 0;
  padding: 10px 12px;
  overflow: auto;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-background-soft);
  color: var(--color-text-2);
  font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
`

const CompileLogPanel = styled.div`
  flex: 0 0 auto;
  max-height: 35%;
  min-height: 100px;
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--color-border);
  background: var(--color-background-soft);
`

const CompileLogHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 8px;
  font-size: 12px;
  font-weight: 500;
  color: var(--color-text-2);
  border-bottom: 1px solid var(--color-border);
  flex-shrink: 0;
`

const CompileLogContent = styled.pre`
  flex: 1;
  margin: 0;
  padding: 8px;
  font-size: 11px;
  font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
  line-height: 1.5;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-all;
  color: var(--color-text-3);
`

const EmptyEditor = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  padding: 24px;

  body[theme-mode='dark'] & {
    .ant-empty {
      margin: 0;
      padding: 30px 34px;
      border: 1px solid color-mix(in srgb, var(--color-primary) 14%, var(--color-border) 86%);
      border-radius: 20px;
      background: linear-gradient(
        180deg,
        color-mix(in srgb, var(--color-background) 88%, var(--color-primary) 12%) 0%,
        color-mix(in srgb, var(--color-background-soft) 94%, black 6%) 100%
      );
      box-shadow: 0 18px 36px rgba(0, 0, 0, 0.18);
    }

    .ant-empty-image {
      margin-bottom: 18px;
      opacity: 1;
      filter: brightness(1.18) contrast(1.18) drop-shadow(0 10px 24px rgba(0, 0, 0, 0.28));
    }

    .ant-empty-image svg {
      width: 72px;
      height: 72px;
    }

    .ant-empty-description {
      max-width: 320px;
      margin: 0 auto;
      color: rgba(235, 235, 245, 0.88);
      font-size: 14px;
      font-weight: 500;
      line-height: 1.65;
      text-shadow: 0 1px 0 rgba(0, 0, 0, 0.24);
    }
  }
`

const EditorStarterCard = styled.div`
  width: min(560px, 100%);
  padding: 28px 30px;
  border-radius: 20px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 12%, var(--color-border) 88%);
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--color-primary-bg) 38%, var(--color-background) 62%) 0%,
    var(--color-background) 100%
  );
  box-shadow: 0 14px 34px rgba(15, 23, 42, 0.06);
`

const EditorStarterBadge = styled.div`
  display: inline-flex;
  align-items: center;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary-bg) 72%, white 28%);
  border: 1px solid color-mix(in srgb, var(--color-primary) 18%, transparent 82%);
`

const EditorStarterTitle = styled.h3`
  margin: 14px 0 10px;
  font-size: 24px;
  line-height: 1.25;
  color: var(--color-text);
`

const EditorStarterDescription = styled.p`
  margin: 0;
  font-size: 14px;
  line-height: 1.75;
  color: var(--color-text-2);
`

const EditorStarterFileRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  margin-top: 16px;
`

const EditorStarterFileChip = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 12px;
  font-size: 13px;
  font-weight: 500;
  color: var(--color-text);
  background: color-mix(in srgb, var(--color-background-soft) 78%, white 22%);
  border: 1px solid var(--color-border);
`

const EditorStarterHint = styled.div`
  font-size: 12px;
  color: var(--color-text-3);
`

const EditorStarterActions = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 20px;
`

const EditorStarterTips = styled.ul`
  margin: 18px 0 0;
  padding-left: 18px;
  color: var(--color-text-2);
  font-size: 13px;
  line-height: 1.8;

  li + li {
    margin-top: 6px;
  }
`

const RightPanel = styled.div`
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--color-background);
`

const EmptyPanel = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
`

const PdfPreviewEmptyDescription = styled.div`
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-width: 300px;
  line-height: 1.7;

  strong {
    font-size: 14px;
    font-weight: 600;
    color: var(--color-text);
  }

  span {
    color: var(--color-text-2);
  }
`

export default WritingPage
