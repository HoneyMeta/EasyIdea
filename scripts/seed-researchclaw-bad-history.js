const crypto = require('crypto')
const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')
const { app, BrowserWindow } = require('electron')

const ROOT_DIR = path.join(__dirname, '..')
const TARGET_USER_DATA = process.env.EASYIDEA_USER_DATA || path.join(os.homedir(), 'AppData', 'Roaming', 'EasyIdeaDev')
const EXPECTED_USER_DATA_BASENAME = 'EasyIdeaDev'
const DEFAULT_RENDERER_HOST = process.env.EASYIDEA_RENDERER_HOST || '127.0.0.1'
const DEFAULT_RENDERER_PORT = Number(process.env.EASYIDEA_RENDERER_PORT || '5590')
const RENDERER_PORT_CACHE_PATH = path.join(ROOT_DIR, '.cache', 'renderer-dev-port.json')
const DB_NAME = 'EasyIdea'
const TOPIC_PREFIX = 'researchclaw-topic-'
const ASSISTANT_ID = 'researchclaw-shared'
const ACTIVE_TOPIC_STORAGE_KEY = 'researchClaw.activeTopicId'
const REMOTE_BINDINGS_STORAGE_KEY = 'researchClaw.remoteConversationBindings'
const TEST_TOPIC_NAME_PREFIX = '科研Claw白屏测试-150条垃圾历史'
const MESSAGE_COUNT = 150

function readRendererPortCache() {
  if (!fs.existsSync(RENDERER_PORT_CACHE_PATH)) {
    return null
  }

  try {
    const payload = JSON.parse(fs.readFileSync(RENDERER_PORT_CACHE_PATH, 'utf8'))
    const port = Number(payload?.port)
    return Number.isInteger(port) && port > 0 ? port : null
  } catch {
    return null
  }
}

function findLatestIndexedDbOriginDir() {
  const indexedDbRoot = path.join(TARGET_USER_DATA, 'IndexedDB')

  if (!fs.existsSync(indexedDbRoot)) {
    return null
  }

  const candidates = fs
    .readdirSync(indexedDbRoot, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && /^http_(127\.0\.0\.1|localhost)_\d+\.indexeddb\.leveldb$/.test(entry.name)
    )
    .map((entry) => {
      const fullPath = path.join(indexedDbRoot, entry.name)
      return {
        name: entry.name,
        fullPath,
        mtimeMs: fs.statSync(fullPath).mtimeMs
      }
    })
    .sort((left, right) => right.mtimeMs - left.mtimeMs)

  return candidates[0] || null
}

function resolveTargetOrigin() {
  if (process.env.RESEARCH_CLAW_SEED_URL) {
    return process.env.RESEARCH_CLAW_SEED_URL
  }

  const cachedPort = readRendererPortCache()
  if (cachedPort) {
    return `http://${DEFAULT_RENDERER_HOST}:${cachedPort}`
  }

  const latestIndexedDbOrigin = findLatestIndexedDbOriginDir()
  if (latestIndexedDbOrigin) {
    const match = latestIndexedDbOrigin.name.match(/^http_(127\.0\.0\.1|localhost)_(\d+)\.indexeddb\.leveldb$/)
    if (match) {
      return `http://${match[1]}:${match[2]}`
    }
  }

  return `http://${DEFAULT_RENDERER_HOST}:${DEFAULT_RENDERER_PORT}`
}

const TARGET_ORIGIN = resolveTargetOrigin()

function assertSafeTarget() {
  const resolved = path.resolve(TARGET_USER_DATA)
  const basename = path.basename(resolved)

  if (basename !== EXPECTED_USER_DATA_BASENAME) {
    throw new Error(`Refusing to run because userData is not ${EXPECTED_USER_DATA_BASENAME}: ${resolved}`)
  }

  if (resolved.toLowerCase().endsWith(`${path.sep}easyidea`)) {
    throw new Error(`Refusing to touch production-like userData path: ${resolved}`)
  }

  return resolved
}

function buildOriginIndexedDbPath() {
  const url = new URL(TARGET_ORIGIN)
  const protocol = url.protocol.replace(':', '')
  const host = url.hostname
  const port = url.port || (url.protocol === 'https:' ? '443' : '80')
  return path.join(TARGET_USER_DATA, 'IndexedDB', `${protocol}_${host}_${port}.indexeddb.leveldb`)
}

function createRequestProbe(url) {
  return new Promise((resolve) => {
    const request = http.get(url, { timeout: 2500 }, (response) => {
      response.resume()
      resolve(response.statusCode >= 200 && response.statusCode < 500)
    })

    request.on('timeout', () => {
      request.destroy()
      resolve(false)
    })

    request.on('error', () => resolve(false))
  })
}

function createLocalSeedServer(port) {
  const server = http.createServer((_, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(`<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>ResearchClaw Local Seeder</title>
  </head>
  <body>
    <div id="app">ResearchClaw Local Seeder</div>
  </body>
</html>`)
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject)
      resolve(server)
    })
  })
}

function isoFromOffset(baseTime, offsetMinutes) {
  return new Date(baseTime + offsetMinutes * 60 * 1000).toISOString()
}

function longMarkdown(turn) {
  return Array.from({ length: 48 }, (_, index) => {
    return [
      `## 第 ${turn + 1} 组超长 Markdown 段落 ${index + 1}`,
      `- 研究假设：异常渲染路径 ${index + 1}`,
      `- 现象：窗口全白、无标题栏、无控制台报错`,
      `- 备注：${'渲染链路回放 '.repeat(18)}`,
      `> ${'这是用于白屏压力复现的超长引用块。'.repeat(20)}`
    ].join('\n')
  }).join('\n\n')
}

function longLatex(turn) {
  return [
    `# LaTeX 压力测试 ${turn + 1}`,
    Array.from({ length: 40 }, (_, index) => {
      return `$$\\int_{0}^{${index + 5}} \\frac{\\sin(x^2) + \\alpha_{${turn}}^{${index}}}{1 + e^{-x}} dx = \\sum_{k=0}^{20} \\frac{x_k^{${index + 2}}}{${index + 1}!}$$`
    }).join('\n'),
    `行内公式：${' $\\left(\\sum_{i=1}^{n} i^2\\right)^2$ '.repeat(32)}`
  ].join('\n\n')
}

function brokenJson(turn) {
  return `{"type":"tool_result","turn":${turn},"payload":{"html":"<div><span>broken","error":{"name":"SyntaxError","message":"Unexpected end of JSON input"},"chunks":[1,2,3,`
}

function overlayHtml(turn) {
  return [
    '<div class="white-screen-overlay" style="position:fixed;inset:0;background:#fff;z-index:999999;pointer-events:auto">',
    `<h1>Overlay test ${turn + 1}</h1>`,
    '<p>如果错误地被当作真实 HTML 注入，整个窗口会被盖白。</p>',
    '</div>'
  ].join('')
}

function malformedHtml(turn) {
  return `<section><header><h2>Malformed HTML ${turn + 1}</h2><style>.danger{position:fixed;inset:0;background:white}</style><div><span>missing closes`
}

function jsSnippet(turn) {
  return [
    '```javascript',
    `window.__researchClawCrashTest = { turn: ${turn}, action: 'replace-body' }`,
    'document.body.innerHTML = \'<div style="position:fixed;inset:0;background:white"></div>\'',
    'throw new Error("Simulated renderer takeover")',
    '```'
  ].join('\n')
}

function brokenFence(turn) {
  return [
    `第 ${turn + 1} 组 broken fence`,
    '```html',
    '<div class="broken-fence">',
    '<span>code fence never closes',
    '',
    '```json',
    '{ "partial": true, "turn": '
  ].join('\n')
}

function sseLeak(turn) {
  return [
    'event: response.output_text.delta',
    `data: {"id":"evt_${turn}","delta":"<div style=\\"position:fixed;inset:0;background:white\\">"}`,
    'event: response.error',
    'data: {"type":"server_error","message":"upstream closed without finish_reason"}',
    'event: done',
    'data: [TRUNCATED'
  ].join('\n')
}

function unicodeMess(turn) {
  return `第 ${turn + 1} 组 Unicode 杂糅：正常文本 \u202Ertl-start\u202C 零宽字符\u200B\u200C\u200D 和孤立代理项测试 \uD83D`
}

function compactStdout(turn) {
  return Array.from(
    { length: 24 },
    (_, index) => `[stdout] turn=${turn} line=${index + 1} ${'trace '.repeat(12)}`
  ).join('\n')
}

function toolLeak(turn) {
  return {
    toolId: `researchclaw_tool_${turn}`,
    toolName: 'researchclaw_apply_patch',
    arguments: {
      cwd: 'F:/works/EasyIdea',
      note: '模拟工具调用泄漏',
      dangerousHtml: overlayHtml(turn)
    },
    content: {
      ok: false,
      error: 'Renderer returned empty documentElement',
      callback: 'onToolResult(undefined)'
    }
  }
}

function fakeThinking(turn) {
  return Array.from(
    { length: 12 },
    (_, index) => `thinking[${turn}:${index}] 检查窗口句柄、历史消息、HTML 注入、异常回调、渲染恢复链路。`
  ).join('\n')
}

function makeBlockBase(messageId, createdAt, type, status = 'success') {
  return {
    id: crypto.randomUUID(),
    messageId,
    type,
    createdAt,
    updatedAt: createdAt,
    status
  }
}

function makeMainTextBlock(messageId, createdAt, content, status = 'success', metadata) {
  return {
    ...makeBlockBase(messageId, createdAt, 'main_text', status),
    content,
    ...(metadata ? { metadata } : {})
  }
}

function makeCodeBlock(messageId, createdAt, content, language = 'text') {
  return {
    ...makeBlockBase(messageId, createdAt, 'code'),
    content,
    language
  }
}

function makeErrorBlock(messageId, createdAt, message) {
  return {
    ...makeBlockBase(messageId, createdAt, 'error', 'error'),
    error: {
      name: 'AIResponseParseError',
      message,
      stack: 'AIResponseParseError: renderer callback aborted at MiniWindowPipeline.onChunk'
    }
  }
}

function makeToolBlock(messageId, createdAt, turn) {
  const leak = toolLeak(turn)
  return {
    ...makeBlockBase(messageId, createdAt, 'tool'),
    toolId: leak.toolId,
    toolName: leak.toolName,
    arguments: leak.arguments,
    content: leak.content
  }
}

function makeThinkingBlock(messageId, createdAt, turn) {
  return {
    ...makeBlockBase(messageId, createdAt, 'thinking'),
    content: fakeThinking(turn),
    thinking_millsec: 8634
  }
}

function makeCompactBlock(messageId, createdAt, turn) {
  const content = compactStdout(turn)
  return {
    ...makeBlockBase(messageId, createdAt, 'compact'),
    content,
    compactedContent: content
  }
}

function buildAssistantPayload(turn, messageId, createdAt) {
  const variant = turn % 15

  switch (variant) {
    case 0:
      return {
        status: 'success',
        blocks: [makeMainTextBlock(messageId, createdAt, longMarkdown(turn), 'success', { label: 'long_markdown' })]
      }
    case 1:
      return {
        status: 'success',
        blocks: [
          makeMainTextBlock(
            messageId,
            createdAt,
            `<div class="research-html-case"><h2>HTML 片段 ${turn + 1}</h2><table><tr><td>${'cell'.repeat(32)}</td></tr></table></div>`,
            'success',
            { label: 'raw_html' }
          )
        ]
      }
    case 2:
      return {
        status: 'success',
        blocks: [makeMainTextBlock(messageId, createdAt, malformedHtml(turn), 'success', { label: 'malformed_html' })]
      }
    case 3:
      return {
        status: 'success',
        blocks: [
          makeMainTextBlock(messageId, createdAt, '这是原始 JS 片段和可疑 script 文本。', 'success', {
            label: 'js_snippet'
          }),
          makeCodeBlock(messageId, createdAt, jsSnippet(turn), 'javascript')
        ]
      }
    case 4:
      return {
        status: 'success',
        blocks: [makeMainTextBlock(messageId, createdAt, overlayHtml(turn), 'success', { label: 'overlay_html' })]
      }
    case 5:
      return {
        status: 'error',
        blocks: [
          makeMainTextBlock(
            messageId,
            createdAt,
            `AI 处理失败回调：onError({ code: 'AI_RESPONSE_PARSE_FAILED', turn: ${turn}, payload: ${brokenJson(turn)} })`,
            'error',
            { label: 'ai_failure_callback' }
          ),
          makeErrorBlock(
            messageId,
            createdAt,
            'AI callback returned malformed payload and interrupted the mini window render flow.'
          )
        ]
      }
    case 6:
      return {
        status: 'success',
        blocks: [
          makeMainTextBlock(messageId, createdAt, '工具调用泄漏测试，包含原始 arguments/result。', 'success', {
            label: 'tool_leak'
          }),
          makeToolBlock(messageId, createdAt, turn)
        ]
      }
    case 7:
      return {
        status: 'success',
        blocks: [makeThinkingBlock(messageId, createdAt, turn)]
      }
    case 8:
      return {
        status: 'success',
        blocks: [makeMainTextBlock(messageId, createdAt, brokenJson(turn), 'success', { label: 'broken_json' })]
      }
    case 9:
      return {
        status: 'success',
        blocks: [makeMainTextBlock(messageId, createdAt, longLatex(turn), 'success', { label: 'latex_stress' })]
      }
    case 10:
      return {
        status: 'success',
        blocks: [makeMainTextBlock(messageId, createdAt, brokenFence(turn), 'success', { label: 'broken_fence' })]
      }
    case 11:
      return {
        status: 'paused',
        blocks: [
          makeMainTextBlock(messageId, createdAt, sseLeak(turn), 'paused', { label: 'sse_half_frame' }),
          makeCompactBlock(messageId, createdAt, turn)
        ]
      }
    case 12:
      return {
        status: 'success',
        blocks: [makeMainTextBlock(messageId, createdAt, unicodeMess(turn), 'success', { label: 'unicode_mess' })]
      }
    case 13:
      return {
        status: 'success',
        blocks: [
          makeMainTextBlock(
            messageId,
            createdAt,
            `<!-- hidden-comment --><svg><foreignObject><body><div>SVG foreignObject ${turn + 1}</div></body></foreignObject></svg>`,
            'success',
            { label: 'svg_foreign_object' }
          )
        ]
      }
    default:
      return {
        status: 'success',
        blocks: [
          makeMainTextBlock(
            messageId,
            createdAt,
            Array.from({ length: 30 }, (_, index) => `1.${index + 1} ${'nested-list '.repeat(16)}`).join('\n'),
            'success',
            { label: 'nested_markdown_list' }
          )
        ]
      }
  }
}

function buildSeedPayload() {
  const seedId = crypto.randomUUID()
  const topicId = `${TOPIC_PREFIX}${seedId}`
  const topicName = `${TEST_TOPIC_NAME_PREFIX}-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}`
  const baseTime = Date.now() - MESSAGE_COUNT * 2 * 60 * 1000
  const messages = []
  const blocks = []

  for (let pairIndex = 0; pairIndex < MESSAGE_COUNT / 2; pairIndex += 1) {
    const userMessageId = crypto.randomUUID()
    const assistantMessageId = crypto.randomUUID()
    const userCreatedAt = isoFromOffset(baseTime, pairIndex * 2)
    const assistantCreatedAt = isoFromOffset(baseTime, pairIndex * 2 + 1)

    const userBlock = makeMainTextBlock(
      userMessageId,
      userCreatedAt,
      `请处理第 ${pairIndex + 1} 组科研Claw异常历史样本，重点关注渲染稳定性、空白页和异常消息兼容。`,
      'success',
      { label: 'seed_prompt' }
    )

    const assistantPayload = buildAssistantPayload(pairIndex, assistantMessageId, assistantCreatedAt)

    messages.push({
      id: userMessageId,
      role: 'user',
      assistantId: ASSISTANT_ID,
      topicId,
      createdAt: userCreatedAt,
      updatedAt: userCreatedAt,
      status: 'success',
      blocks: [userBlock.id]
    })

    messages.push({
      id: assistantMessageId,
      role: 'assistant',
      assistantId: ASSISTANT_ID,
      topicId,
      createdAt: assistantCreatedAt,
      updatedAt: assistantCreatedAt,
      status: assistantPayload.status,
      blocks: assistantPayload.blocks.map((block) => block.id)
    })

    blocks.push(userBlock, ...assistantPayload.blocks)
  }

  return {
    topic: {
      id: topicId,
      type: 'chat',
      assistantId: ASSISTANT_ID,
      name: topicName,
      createdAt: messages[0].createdAt,
      updatedAt: messages[messages.length - 1].createdAt,
      prompt: '',
      messages
    },
    blocks,
    topicPrefix: TOPIC_PREFIX,
    topicNamePrefix: TEST_TOPIC_NAME_PREFIX,
    activeTopicKey: ACTIVE_TOPIC_STORAGE_KEY,
    remoteBindingsKey: REMOTE_BINDINGS_STORAGE_KEY
  }
}

function seedInRenderer(payload) {
  const requestToPromise = (request) => {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error || new Error('IndexedDB request failed'))
    })
  }

  const transactionDone = (transaction) => {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction aborted'))
      transaction.onerror = () => reject(transaction.error || new Error('IndexedDB transaction failed'))
    })
  }

  const openDb = () => {
    return new Promise((resolve, reject) => {
      const request = window.indexedDB.open('EasyIdea')

      request.onerror = () => reject(request.error || new Error('Failed to open EasyIdea IndexedDB'))
      request.onupgradeneeded = () => {
        reject(
          new Error('EasyIdea IndexedDB schema was not initialized on this origin. Please open the dev app once first.')
        )
      }
      request.onsuccess = () => resolve(request.result)
    })
  }

  return (async () => {
    const db = await openDb()
    const storeNames = Array.from(db.objectStoreNames)

    if (!storeNames.includes('topics') || !storeNames.includes('message_blocks')) {
      db.close()
      throw new Error(`EasyIdea IndexedDB is missing expected stores: ${storeNames.join(', ')}`)
    }

    const cleanupTx = db.transaction(['topics', 'message_blocks'], 'readwrite')
    const cleanupTopicsStore = cleanupTx.objectStore('topics')
    const cleanupBlocksStore = cleanupTx.objectStore('message_blocks')
    const existingTopics = await requestToPromise(cleanupTopicsStore.getAll())
    const staleTopics = existingTopics.filter((topic) => {
      return (
        topic &&
        typeof topic.id === 'string' &&
        topic.id.startsWith(payload.topicPrefix) &&
        typeof topic.name === 'string' &&
        topic.name.startsWith(payload.topicNamePrefix)
      )
    })

    for (const topic of staleTopics) {
      const blockIds = Array.isArray(topic.messages)
        ? topic.messages.flatMap((message) => (Array.isArray(message.blocks) ? message.blocks : []))
        : []

      for (const blockId of blockIds) {
        cleanupBlocksStore.delete(blockId)
      }

      cleanupTopicsStore.delete(topic.id)
    }

    await transactionDone(cleanupTx)

    const seedTx = db.transaction(['topics', 'message_blocks'], 'readwrite')
    const topicsStore = seedTx.objectStore('topics')
    const blocksStore = seedTx.objectStore('message_blocks')

    for (const block of payload.blocks) {
      blocksStore.put(block)
    }

    topicsStore.put(payload.topic)

    window.localStorage.removeItem(payload.remoteBindingsKey)
    window.localStorage.setItem(payload.activeTopicKey, payload.topic.id)

    await transactionDone(seedTx)
    db.close()

    return {
      topicId: payload.topic.id,
      topicName: payload.topic.name,
      messageCount: payload.topic.messages.length,
      blockCount: payload.blocks.length,
      removedSeedTopics: staleTopics.length
    }
  })()
}

async function main() {
  const safeUserData = assertSafeTarget()
  const indexedDbPath = buildOriginIndexedDbPath()

  if (!fs.existsSync(path.join(safeUserData, 'IndexedDB'))) {
    throw new Error(
      `IndexedDB directory was not found under ${safeUserData}. Please open the local dev app once before seeding.`
    )
  }

  if (!fs.existsSync(indexedDbPath)) {
    throw new Error(`Expected dev IndexedDB origin was not found: ${indexedDbPath}`)
  }

  const url = new URL(TARGET_ORIGIN)
  const probeOk = await createRequestProbe(TARGET_ORIGIN)
  const server = probeOk ? null : await createLocalSeedServer(Number(url.port || 80))

  app.commandLine.appendSwitch('disable-http-cache')
  app.setPath('userData', safeUserData)
  app.setPath('sessionData', safeUserData)

  await app.whenReady()

  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: {
      contextIsolation: true,
      sandbox: false,
      backgroundThrottling: false
    }
  })

  try {
    await win.loadURL(TARGET_ORIGIN)
    const payload = buildSeedPayload()
    const result = await win.webContents.executeJavaScript(
      `(${seedInRenderer.toString()})(${JSON.stringify(payload)})`,
      true
    )

    console.log(`Seeded ResearchClaw bad history into ${safeUserData}`)
    console.log(`- topicId: ${result.topicId}`)
    console.log(`- topicName: ${result.topicName}`)
    console.log(`- messageCount: ${result.messageCount}`)
    console.log(`- blockCount: ${result.blockCount}`)
    console.log(`- removedPreviousSeedTopics: ${result.removedSeedTopics}`)
    console.log(`- origin: ${TARGET_ORIGIN}`)
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve))
    }

    if (!win.isDestroyed()) {
      win.destroy()
    }

    app.quit()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : error)
  process.exitCode = 1

  if (app.isReady()) {
    app.quit()
  }
})
