import { getCrossToolDefinitions } from '@renderer/pages/project/cross-generate/crossGenerateTools'
import type { ModuleType } from '@renderer/services/CrossModuleService'

export const EASYIDEA_DOMAIN_MCP_SERVER_KEY = 'easyidea-domain'

export function toOpenCodeMcpToolName(toolName: string, serverKey = EASYIDEA_DOMAIN_MCP_SERVER_KEY): string {
  const normalizedToolName = String(toolName || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
  return `${serverKey}_${normalizedToolName}`
}

export function resolveEasyIdeaDomainToolTarget(moduleType?: string | null): ModuleType | undefined {
  if (
    moduleType === 'idea' ||
    moduleType === 'coding' ||
    moduleType === 'writing' ||
    moduleType === 'report' ||
    moduleType === 'datahub' ||
    moduleType === 'references' ||
    moduleType === 'journals' ||
    moduleType === 'git'
  ) {
    return moduleType
  }

  return undefined
}

function buildProjectManagementToolsMarkdown(): string {
  const tools = [
    {
      name: 'project_list',
      description: 'List current EasyIdea projects before deciding whether to reuse or create one.',
      parameters: {}
    },
    {
      name: 'project_create',
      description:
        'Create a real EasyIdea project and optionally open a target module after creation. If you organize or generate initial project files after this call, finish by calling git_commit_checkpoint to create the first meaningful archive.',
      parameters: {
        projectName: 'The exact project name to create in EasyIdea',
        description: 'Optional short project description',
        major: 'Optional major or academic background',
        researchDirection: 'Optional specific research direction',
        module: 'Optional target module to open after creation',
        openAfterCreate: 'Whether to open the created project, defaults to true',
        forceDuplicate: 'Create another project even if the same name already exists',
        existingProjectPath:
          'Optional absolute path to an already-organized existing folder. When provided, register THIS folder as the project root as-is (no new folder is created), instead of scaffolding a new empty project under research-projects. Use this after in-place organizing a user folder.',
        deferInitialArchive:
          'Optional boolean. Use true when you must call project_create before organizing files; then finish by calling git_commit_checkpoint after all files are moved/generated.'
      }
    },
    {
      name: 'project_open',
      description: 'Open or switch to an EasyIdea project and optionally focus a specific module.',
      parameters: {
        projectId: 'Optional project ID to open',
        projectName: 'Optional exact project name to open',
        module: 'Optional target module to focus, defaults to idea'
      }
    },
    {
      name: 'browser_open_research',
      description: 'Open a browser research entry such as Google Scholar or a specific URL.',
      parameters: {
        query: 'Optional Scholar search query',
        url: 'Optional direct URL to open instead of search query'
      }
    }
  ]

  return [
    '# EasyIdea Domain Tools (research)',
    'These project-management tools are already bound through the EasyIdea Domain MCP in the current OpenCode session.',
    'Use the exact OpenCode-visible MCP tool IDs in this session, not bare legacy names.',
    `Research-surface tool IDs: ${toOpenCodeMcpToolName('project_list')} / ${toOpenCodeMcpToolName('project_create')} / ${toOpenCodeMcpToolName('project_open')} / ${toOpenCodeMcpToolName('browser_open_research')}.`,
    `Home workbench (per-project research status, progress and todos): ${toOpenCodeMcpToolName('project_status_get')} / ${toOpenCodeMcpToolName('project_status_set')} / ${toOpenCodeMcpToolName('project_todo_add')} / ${toOpenCodeMcpToolName('project_todo_update')}. Update them when the user asks (e.g. "标记为已投稿", "把审稿意见拆成待办") or when a task clearly finishes a todo; status must be one of the existing options.`,
    `Weekly progress / 本周进展 / 组会汇报: call ${toOpenCodeMcpToolName('project_weekly_digest')} (projectId for one project, allProjects=true for every project, default last 7 days), then write the summary in Chinese Markdown strictly from its facts following writingGuide (本周完成 / 关键结果 / 问题与阻碍 / 下周计划). Key results may only quote recorded experiment metrics with their run # and commit; never invent progress, numbers or citations. Save it with ${toOpenCodeMcpToolName('project_weekly_digest_save')} only when the user asks.`,
    `The user's current stay (which project/module/page the main window is showing) is NOT injected into the conversation. When you need it — e.g. the user says "当前/这个页面/这里" — call ${toOpenCodeMcpToolName('get_current_stay')}. The session keeps its own bound project as the default operation target; do not switch targets just because the current stay differs.`,
    `When the task is writing / report / datahub work, the same OpenCode session also exposes module tools such as ${toOpenCodeMcpToolName('writing_scan_templates')} / ${toOpenCodeMcpToolName('writing_get_template_detail')} / ${toOpenCodeMcpToolName('writing_request_template_switch')} / ${toOpenCodeMcpToolName('report_get_styles')} / ${toOpenCodeMcpToolName('report_save_html_slide')} / ${toOpenCodeMcpToolName('report_save_html_deck')} / ${toOpenCodeMcpToolName('datahub_add_item')} / ${toOpenCodeMcpToolName('datahub_update_item')} / ${toOpenCodeMcpToolName('file_replace')}.`,
    `For literature/PDF stages, use ${toOpenCodeMcpToolName('references_add')} / ${toOpenCodeMcpToolName('references_download_pdf')} to store metadata and attach PDFs after the user selects candidate papers; use ${toOpenCodeMcpToolName('references_read_markdown')} only after readable Markdown exists.`,
    `For questions answered from a project's reference library (问文献库 / answers with sources), call ${toOpenCodeMcpToolName('references_search_passages')}, judge each passage's relevance in this turn, then submit an answer whose every sentence cites [P#] via ${toOpenCodeMcpToolName('references_grounded_answer')}; never cite anything outside the returned passages.`,
    `For journal matching stages, collect requirements first, then use ${toOpenCodeMcpToolName('journals_get_innovation_context')} / ${toOpenCodeMcpToolName('journals_external_search')} / ${toOpenCodeMcpToolName('journals_search_official_site')} / ${toOpenCodeMcpToolName('journals_resolve_recommendations')}.`,
    ...tools.map((tool) => {
      const parameters = Object.entries(tool.parameters || {})
        .map(([key, value]) => `  - ${key}: ${value}`)
        .join('\n')
      return [`- ${toOpenCodeMcpToolName(tool.name)} (raw: ${tool.name}): ${tool.description}`, parameters]
        .filter(Boolean)
        .join('\n')
    })
  ].join('\n\n')
}

export function buildEasyIdeaDomainToolsMarkdown(moduleType?: string | null): string {
  const targetModule = resolveEasyIdeaDomainToolTarget(moduleType)
  if (!targetModule) {
    if (moduleType === 'research' || !moduleType) {
      return buildProjectManagementToolsMarkdown()
    }
    return ''
  }

  const tools = getCrossToolDefinitions({ targetModule })
  if (!tools.length) {
    return ''
  }

  const toolNameExamples =
    targetModule === 'idea'
      ? [
          'Use the exact OpenCode-visible MCP tool IDs in this session, not bare legacy names.',
          `For idea map operations, prefer ${toOpenCodeMcpToolName('idea_get_maps')} / ${toOpenCodeMcpToolName('idea_create_map')} / ${toOpenCodeMcpToolName('idea_delete_map')} / ${toOpenCodeMcpToolName('idea_set_main_branch')} in the current turn.`,
          `For idea node operations, prefer ${toOpenCodeMcpToolName('idea_get_main_branch')} / ${toOpenCodeMcpToolName('idea_get_node_detail')} / ${toOpenCodeMcpToolName('idea_get_block_detail')} / ${toOpenCodeMcpToolName('idea_add_node')} / ${toOpenCodeMcpToolName('idea_edit_node')} / ${toOpenCodeMcpToolName('idea_split_block')} in the current turn.`,
          `For research direction expansion or brainstorming, create exactly three aggregate direction nodes with ${toOpenCodeMcpToolName('idea_add_node')}; each call must pass a real blocks JSON argument for application scenarios, improvement points, validation experiments, evidence, and risks. Do not merely write block-like content in description or the final reply, and do not create 3-5 external child nodes.`,
          `For other structured idea outputs such as literature interpretation, research plans, paper creation, deep research, node combination, or node comparison, prefer one ${toOpenCodeMcpToolName('idea_add_node')} call with blocks to create an aggregate node instead of many sibling canvas nodes.`,
          'Idea aggregate node blocks are one-level only: do not write block.children / nested blocks. When enriching a selected internal block, update its summary/detail or create real external canvas nodes instead of hidden child blocks.',
          `For one-click annotation processing, first call ${toOpenCodeMcpToolName('idea_get_annotations')}; after each successful modification, clear that node's annotation via ${toOpenCodeMcpToolName('idea_edit_node')} with annotation="".`
        ]
      : targetModule === 'report'
        ? [
            'Use the exact OpenCode-visible MCP tool IDs in this session, not bare legacy names.',
            `For PPT creation or full rebuild, first call ${toOpenCodeMcpToolName('report_get_styles')} to read style guidance and editable-PPTX HTML constraints.`,
            `Generate the slide HTML yourself. For multi-page PPT creation, save the real deck one page at a time with ${toOpenCodeMcpToolName('report_save_html_slide')} (first page mode=replace, later pages mode=append); use ${toOpenCodeMcpToolName('report_save_html_deck')} only for small batches or sourceDir import.`,
            `Use ${toOpenCodeMcpToolName('report_get_deck')} before modifying an existing HTML deck, ${toOpenCodeMcpToolName('report_resync_html_deck_slides_json')} only when an old editable slidesJson view is explicitly needed, and ${toOpenCodeMcpToolName('report_export_deck')} when the user asks for PPTX/PDF/HTML output.`,
            `For report annotation tasks, first read or use the provided annotationId values; after each successful slide modification and verification, call ${toOpenCodeMcpToolName('report_delete_annotations')} for that exact annotationId. Keep failed or unverified annotations.`,
            'Use explicit LaTeX delimiters or data-latex/data-formula for formulas. If source material contains formulas, losses, training objectives, or symbolic constraints, preserve at least one core formula instead of deleting formulas to avoid rendering work.',
            'Keep card title/body as separated h/p blocks with fixed spacing, never use standalone span as a main text block, cap each slide to one core point plus 3-4 short supporting points, and keep SVG diagrams in explicit pt-sized boxes that do not overlap title/body text.',
            'For table pages, prefer semantic <table> with fixed column widths and short cells instead of hand-built absolute-positioned pseudo tables.',
            `When the report needs visuals, prefer ${toOpenCodeMcpToolName('datahub_add_item')} / ${toOpenCodeMcpToolName('datahub_update_item')} to create real chart assets, and ${toOpenCodeMcpToolName('references_get_images')} to fetch reusable reference images before binding them into report slides.`,
            'For 6+ page decks, avoid all-text outputs: include table/chart/diagram/figure pages whenever the content supports visualization.',
            `Do not use ${toOpenCodeMcpToolName('file_create')} / ${toOpenCodeMcpToolName('file_append')} / ${toOpenCodeMcpToolName('file_replace')} to fake report module data; they are only acceptable as temporary HTML inputs for ${toOpenCodeMcpToolName('report_save_html_slide')} htmlFilePath or ${toOpenCodeMcpToolName('report_save_html_deck')} sourceDir, and the real deck must be persisted by report save tools.`
          ]
        : targetModule === 'datahub'
          ? [
              'Use the exact OpenCode-visible MCP tool IDs in this session, not PascalCase log/display names.',
              `When the current context includes an itemId, call ${toOpenCodeMcpToolName('datahub_get_item')} with that itemId before modifying an existing chart or image.`,
              `For existing raster-image edits, prefer ${toOpenCodeMcpToolName('datahub_image_edit')} with sourceItemId/targetItemId after reading ${toOpenCodeMcpToolName('datahub_get_item')}.`,
              `For draw.io structured canvas updates, write a real diagram.drawio file and then call ${toOpenCodeMcpToolName('datahub_update_item')} with a non-empty diagramXmlPath; ${toOpenCodeMcpToolName('datahub_render_svg_png')} only updates preview/final image assets and does not update the editable canvas.`
            ]
          : targetModule === 'coding'
            ? [
                'Use native OpenCode tools first for normal code work: Bash/PowerShell for commands, Read/Grep/Glob for inspection, and Edit/MultiEdit/ApplyPatch for existing-file edits.',
                'Use native OpenCode Write only for new files or when the user explicitly asks to replace or regenerate an entire file.',
                'For small or line-scoped coding requests, only edit the requested region and do not rewrite or clean up unrelated file content.',
                `Do not use EasyIdea coding MCP tools such as ${toOpenCodeMcpToolName('coding_read_file')} / ${toOpenCodeMcpToolName('coding_edit_file')} for ordinary code reads or writes; keep them as compatibility fallback only when native OpenCode tools cannot access the active workspace.`,
                `Every script run is recorded in the 实验记录 log (command, params, commit, exit code, metrics, figures). When you write experiment code, save final metrics as flat JSON under results/ (e.g. results/metrics.json) and figures under results/ so they are captured; read past runs with ${toOpenCodeMcpToolName('coding_get_experiment_runs')} instead of guessing earlier numbers.`
              ]
            : targetModule === 'writing'
              ? [
                  'Use the exact OpenCode-visible MCP tool IDs in this session, not bare legacy names.',
                  `For template discovery and switching, call ${toOpenCodeMcpToolName('writing_scan_templates')} first, inspect details with ${toOpenCodeMcpToolName('writing_get_template_detail')}, then switch with ${toOpenCodeMcpToolName('writing_request_template_switch')} or ${toOpenCodeMcpToolName('writing_set_template')} after confirmation.`,
                  `For a DOCX task, first determine whether the target file is currently open in the EasyIdea Word workbench with ${toOpenCodeMcpToolName('writing_docx_get_live_sessions')}({ filePath }) when there is any ambiguity. If it is open, call ${toOpenCodeMcpToolName('writing_docx_get_context')} / ${toOpenCodeMcpToolName('writing_docx_list_targets')} before generating a rewrite and inspect contentKind. Use ${toOpenCodeMcpToolName('writing_docx_save_revision')} only for fixed review candidates: polish, plagiarism reduction, AI-rate reduction, and imported plagiarism/AI-rate report targets; it writes real tracked changes authored "EasyIdea AI" plus an anchored 候选预览 comment, leaves the target revisionState:"pending" for the user to accept/reject, and counts only when it returns candidateCreated:true. For fixed-review full-document/all-paragraph polish, page the workbench's pre-created per-paragraph targets with ${toOpenCodeMcpToolName('writing_docx_list_targets')}({ filePath, kind:"polish", status:"rewriting", limit:5, offset:0 }), call ${toOpenCodeMcpToolName('writing_docx_save_revision')}({ filePath, targetId, kind, replacementText, summary }) once per target, then list again from offset 0 (saved targets drop out). Only if list_targets returns zero targets, read locators with the read-only ${toOpenCodeMcpToolName('writing_docx_offline_get_structure')}({ filePath, paragraphOffset, paragraphLimit }) (no transaction) and call ${toOpenCodeMcpToolName('writing_docx_save_revision')} with locator + sourceText. At most 20 candidates per batch, without ${toOpenCodeMcpToolName('writing_docx_create_target')} or asking the user to select one paragraph. replacementText must keep every citation marker of the source such as [12] or [3-5]. Ordinary Word edits, even plainText, must use the checkpoint transaction workflow (every write is visible in the editor at once as one undo step): ${toOpenCodeMcpToolName('writing_docx_begin_offline_transaction')}({ workflowKind:"direct_edit" }) → ${toOpenCodeMcpToolName('writing_docx_offline_get_structure')} → ${toOpenCodeMcpToolName('writing_docx_offline_execute_action')} with docx.offline.text.replaceByLocator for text replacement, docx.offline.text.replaceManyByLocator for capped paragraph batches of at most 20 replacements, docx.offline.text.formatByLocator for formatting-only changes such as italic/bold/underline/color/font/font size, or another structured action → ${toOpenCodeMcpToolName('writing_docx_commit_offline_transaction')}; full-document/all-paragraph/every-paragraph direct-edit requests should use paragraphs[].locator from offline_get_structure (paragraph-relative ranges; pass locator plus the exact sourceText) and must not ask the user to select one paragraph first. Direct text success must have candidateCreated:false, commentCreated:false, replacementVerified:true, originalTextRemoved:true, exactRangeVerified:true, and locationVerified:true. Formatting success must have formatVerified:true, selectionTextPreserved:true, allTargetRunsFormatted:true, exactRangeVerified:true, and locationVerified:true. replaceByLocator/replaceManyByLocator must not carry formatting parameters. OpenCode generates replacementText; MCP only locates, writes, and verifies without calling AI. For equation/equationInTable/tableCell/tableRange, use the same offline transaction workflow and check verification fields such as data.verified, data.locationVerified, data.mathObjectVerified, data.numberPreserved, and data.cellVerified before claiming completion; after begin_offline_transaction you must close the transaction before the final reply by committing a verified write or calling ${toOpenCodeMcpToolName('writing_docx_abort_offline_transaction')} / ${toOpenCodeMcpToolName('writing_docx_unlock_offline_edit')} on failure, no-op, or cancellation, and ${toOpenCodeMcpToolName('writing_docx_get_offline_transaction')} can confirm transactionOpen:false; uncommitted transactions are aborted at the end of the turn and time out after 30 minutes. Never edit OOXML by hand or unzip/rezip the .docx. Never call ${toOpenCodeMcpToolName('writing_docx_save_revision')} while transactionOpen:true; blockedByOfflineTransaction:true is a hard stop until the transaction is committed, aborted, or unlocked. For formulas, if the selected/right-clicked context includes an equation number or table-numbered layout, use docx.offline.equation.replaceByLocator with equationNumberText or locator:{tableIndex,rowIndex,equationColumnIndex}; ask the user to reselect only after offline structure lookup reports ambiguity or no safe target. For image/field/toc/headerFooter/unknownComplex, follow recommendedAction with ${toOpenCodeMcpToolName('writing_docx_execute_action')} or the offline structured transaction. For DOCX image replacement after DataHub image generation/editing, call ${toOpenCodeMcpToolName('writing_docx_replace_image')} with imagePath/dataUrl. For inserting a new generated image, call ${toOpenCodeMcpToolName('writing_docx_insert_image')} with imagePath/dataUrl and a targetId or rsel-* runtimeSelectionId from hidden context/tool result; never copy targetId into runtimeSelectionId/selectionAnchorId because those must be rsel-* values. If no safe anchor is available, first call ${toOpenCodeMcpToolName('writing_docx_get_structure')} to inspect headings/figures/tables and candidates, then call ${toOpenCodeMcpToolName('writing_docx_resolve_insert_position')} or pass figureLabel/title/caption/nearText/section/query into ${toOpenCodeMcpToolName('writing_docx_insert_image')} so the tool can deterministically locate the insertion point; insert_image can also extract deterministic hints from DataHub generated image records. Ask the user to choose "加入聊天" only after structure lookup and resolver both fail. Do not retry at the current cursor. Do not call ${toOpenCodeMcpToolName('writing_docx_save_revision')} merely to add or adjust a caption unless the user explicitly requested a fixed review candidate. Do not call bare writing_docx_* names, PascalCase names, generic office_docx_replace_text, file tools, or shell-based DOCX rewrites for any live file. If ${toOpenCodeMcpToolName('writing_docx_get_live_sessions')} returns isOpen=false, closed DOCX files may use the regular DOCX / Word Skill.`,
                  `If a direct DOCX live tool is unavailable in the current schema, use ${toOpenCodeMcpToolName('mcp_list_tools')} with groupIds=["writing"] and ${toOpenCodeMcpToolName('mcp_call_tool')} with toolId="domain:easyidea-domain:writing_docx_get_context" or the matching domain:easyidea-domain:writing_docx_* toolId.`,
                  'Template tools only read/switch deterministic template state. If existing manuscript content must be migrated, generate that migration in the current OpenCode conversation and then write/compile it explicitly.',
                  `After writing edits, use ${toOpenCodeMcpToolName('writing_compile_latex')} before claiming the LaTeX draft is ready.`,
                  `When the text reports an experiment number, call ${toOpenCodeMcpToolName('coding_get_experiment_runs')} and use only recorded metric values, citing their source as citeAs (e.g. "accuracy 0.983（run #3, commit 40bda8d）"); never invent numbers that are not in the log.`,
                  `When a claim needs support from the user's reference library, use ${toOpenCodeMcpToolName('references_search_passages')} and ${toOpenCodeMcpToolName('references_grounded_answer')}; cite only passages they return and never invent citations.`
                ]
              : targetModule === 'references'
                ? [
                    'Use the exact OpenCode-visible MCP tool IDs in this session, not bare legacy names.',
                    `For candidate papers, add metadata with ${toOpenCodeMcpToolName('references_add')} only after the user selects or approves them; do not batch-import every search hit by default.`,
                    `For PDFs, call ${toOpenCodeMcpToolName('references_download_pdf')} first to attach the file. If readable Markdown is missing, enter the document reading page for on-demand preparation, or explicitly call ${toOpenCodeMcpToolName('references_parse_pdf_with_paddleocr')} only when tool-side local parsing is required.`,
                    `If ${toOpenCodeMcpToolName('references_download_pdf')} fails, include its verificationUrls in the final reply so the user can open the DOI/source/search links and verify or download manually.`,
                    `After readable Markdown exists, read evidence with ${toOpenCodeMcpToolName('references_get_markdown')} / ${toOpenCodeMcpToolName('references_read_markdown')} or reader tools before interpreting.`,
                    `For library questions ("问文献库", or any request for answers with sources), follow the grounded workflow: ${toOpenCodeMcpToolName('references_search_passages')} → write a one-sentence relevance summary and a 0-10 score for each passage in this turn, keep only relevant ones → answer citing every sentence with [P#] → ${toOpenCodeMcpToolName('references_grounded_answer')}. Never use knowledge, numbers or papers outside the kept passages; state unsupported parts as "文献库中未找到……". If uncitedSentences or invalidPassageIds come back, fix the answer and call it again. Reply with the returned answerMarkdown.`,
                    `Reading notes are deterministic data tools: use ${toOpenCodeMcpToolName('notes_list')} / ${toOpenCodeMcpToolName('notes_get')} before editing, and ${toOpenCodeMcpToolName('notes_create')} / ${toOpenCodeMcpToolName('notes_update')} only after doing the reasoning in the current OpenCode turn.`,
                    `When the summary-notes switch is on and the user asks to interpret/summarize/compare selected literature blocks, persist the visible answer as a reading note with ${toOpenCodeMcpToolName('notes_create')} or ${toOpenCodeMcpToolName('notes_update')}. Prefer updating the current or matching note; create a new note when no suitable note exists.`,
                    'Creating and updating notes may set or revise title; markdown must contain only user-facing note content, not tool progress, checklists, or internal process text.',
                    `Reference-scoped notes must include at least one blockLinks item from selected source blocks. Do not create a reference note without a source block; use project/global notes instead.`,
                    'For blockLinks, prefer full objects {referenceId, blockId, pageNumber, rects, text, anchorId?}; selected anchorId/blockId strings are also accepted and resolved deterministically.',
                    'OpenCode Only: EasyIdea MCP/skills never call AI internally. When the 总结笔记 switch is off, do not proactively create or update notes unless the user explicitly asks.'
                  ]
                : targetModule === 'journals'
                  ? [
                      'Use the exact OpenCode-visible MCP tool IDs in this session, not bare legacy names.',
                      'Ask for submission requirements before matching journals: field, article type, target rank, OA/fee preference, review speed, indexing, and exclusions.',
                      `Use ${toOpenCodeMcpToolName('journals_get_innovation_context')} for project context, ${toOpenCodeMcpToolName('journals_external_search')} for AI-side candidate discovery, ${toOpenCodeMcpToolName('journals_search_official_site')} for official-page evidence, and ${toOpenCodeMcpToolName('journals_resolve_recommendations')} to normalize recommendations.`
                    ]
                  : []

  return [
    `# EasyIdea Domain Tools (${targetModule})`,
    'These tools are already bound through the EasyIdea Domain MCP in the current OpenCode session.',
    'Do not claim domain tools are unavailable. Read first, then mutate real project data when the user asks.',
    `OpenCode namespaces MCP tools by server key. For this server, call tools as \`${EASYIDEA_DOMAIN_MCP_SERVER_KEY}_<tool_name>\`, not bare legacy names like \`idea_get_maps\`.`,
    'Do not use WebFetch/WebSearch to inspect external docs for tool discovery. The exact OpenCode-visible EasyIdea MCP tool IDs you need are listed below and are already callable in this session.',
    ...toolNameExamples,
    ...tools.map((tool) => {
      const parameters = Object.entries(tool.parameters || {})
        .map(([key, value]) => `  - ${key}: ${value}`)
        .join('\n')
      return [`- ${toOpenCodeMcpToolName(tool.name)} (raw: ${tool.name}): ${tool.description}`, parameters]
        .filter(Boolean)
        .join('\n')
    })
  ]
    .filter(Boolean)
    .join('\n\n')
}
