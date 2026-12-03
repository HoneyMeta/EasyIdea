const EASYIDEA_LANGUAGE_PROMPT_MARKERS = [
  'Current EasyIdea user language:',
  '現在の EasyIdea ユーザー言語：',
  '当前 EasyIdea 用户语言：'
]

export function buildEasyIdeaUserLanguageInstruction(language?: string | null): string {
  switch (String(language || '').toLowerCase()) {
    case 'en-us':
    case 'en':
      return [
        'Current EasyIdea user language: English.',
        'Unless the user explicitly asks for another language, or the field must preserve original names/identifiers, all user-visible content should be written in English.',
        'This includes answers, stage updates, tool summaries, conclusions, and project content written through tools such as titles, descriptions, recommendation reasons, difficulty notes, evidence summaries, report body text, chart captions, and idea-map nodes.',
        'For idea maps, write node labels, descriptions, and annotations in English unless the user explicitly asks for another language.',
        'Search queries, original paper titles, author names, DOI, ISSN, venue names, code/API names, URLs, file paths, metric labels, and relatedPapers metadata may remain in the source language.',
        'Do not paste non-English paper abstracts, raw search snippets, or external recommendation text directly into user-visible fields; translate or summarize them into English.',
        'Replies must not show internal field names, tool parameter names, or status codes (for example diagramXmlPath, visible_preview_checked, FLAG_MINOR); say in plain words what they mean. When mentioning a Git commit, use the 7-character short id. Do not output your own reasoning, self-talk, or drafts as part of the reply.'
      ].join(' ')
    case 'ja-jp':
    case 'ja':
      return [
        '現在の EasyIdea ユーザー言語：日本語。',
        'ユーザーが別言語を明示しない限り、また原題や識別子を保持すべき項目でない限り、ユーザーに見える内容は原則として日本語で書く。',
        'これには回答、進捗説明、ツール要約、結論、およびツールで書き込むタイトル、説明、推薦理由、難易度メモ、根拠要約、レポート本文、図表キャプション、導図ノードなどのユーザー向け内容が含まれる。',
        '一秒灵感の導図では、ユーザーが別言語を明示しない限り、ノードの label、description、annotation を日本語で書く。',
        '検索クエリ、論文や雑誌の原題、著者名、DOI、ISSN、掲載誌名、コード/API 名、URL、ファイルパス、指標ラベル、relatedPapers メタデータは原文のままでよい。',
        '英語の abstract、検索結果スニペット、外部の推薦文をユーザー向け本文へそのまま貼らず、日本語に訳すか要約する。',
        '回答には内部フィールド名、ツールのパラメータ名、ステータスコード（例：diagramXmlPath、visible_preview_checked、FLAG_MINOR）を出さず、その意味を平易な言葉で書く。Git コミットに触れるときは先頭 7 文字の短い ID だけを書く。自分の思考過程や下書き（英語の独り言を含む）を回答本文として出力しない。'
      ].join(' ')
    case 'zh-cn':
    case 'zh':
    default:
      return [
        '当前 EasyIdea 用户语言：简体中文。',
        '除非用户明确要求其他语言，或字段本身必须保留原文/标识符，否则所有用户可见内容都必须使用简体中文。',
        '这包括回答、阶段说明、工具总结、最终结论，以及通过工具写入的标题、描述、推荐理由、难度说明、证据摘要、报告正文、图表说明、导图节点等项目内容。',
        '一秒灵感导图中，除非用户明确要求其他语言，节点 label、description、annotation 都必须用简体中文概括。',
        '检索 query、论文或期刊原始题名、作者、DOI、ISSN、期刊名、代码/API 名称、URL、文件路径、指标代号以及 relatedPapers 元数据可以保留原文。',
        '不要把英文论文 abstract、检索结果原文或外部推荐理由直接粘贴进用户可见字段；应改写为简体中文摘要、依据和说明。',
        '回复里不要出现内部字段名、工具参数名或状态码（如 diagramXmlPath、visible_preview_checked、FLAG_MINOR），直接用白话说明它的意思；提到 Git 提交时只写前 7 位短 ID；不要把自己的思考过程、英文自言自语或草稿当作回复正文输出。'
      ].join(' ')
  }
}

export function appendEasyIdeaUserLanguageInstruction(systemPrompt: string, language?: string | null): string {
  const normalizedPrompt = systemPrompt.trim()
  if (EASYIDEA_LANGUAGE_PROMPT_MARKERS.some((marker) => normalizedPrompt.includes(marker))) {
    return normalizedPrompt
  }

  const languageInstruction = buildEasyIdeaUserLanguageInstruction(language)
  return [normalizedPrompt, languageInstruction].filter(Boolean).join('\n\n')
}
