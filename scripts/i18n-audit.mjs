// i18n 审计：扫描 renderer 里用户可见的「写死中文」。
// 只产出清单，不改任何源码。用法：node scripts/i18n-audit.mjs
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve('src/renderer/src')
const OUT = path.resolve('docs/i18n-hardcoded-audit.md')

const HAN = /\p{Script=Han}/u
const HAN_G = /[\p{Script=Han}　-〿＀-￯]/u

// 跳过：测试、语言文件、storybook、d.ts
const SKIP_RE = /(\.test\.|\.spec\.|__tests__|__mocks__|\.stories\.|\.d\.ts$|[\\/]i18n[\\/]locales[\\/])/

// 提示词 / 服务 / 内部逻辑文件：里面的中文多是发给 AI 的 prompt、skill 指令、内部错误串，
// 默认不该 i18n 化。这些文件只做文件级汇总，不逐行进 UI 清单。
const PROMPT_FILE_RE =
  /([\\/]services[\\/]|[\\/]aiCore[\\/]|[\\/]store[\\/]|Prompt|prompts|crossGenerateTools|BuiltInSkillService|SkillAiService|Workflow|skill|Skill|ToolDef|tools?\.ts$|Compliance|QualityService|ReaderService|ResearchClaw\w*Service)/

const ATTR_RE =
  /(?:placeholder|title|label|tooltip|aria-label|alt|okText|cancelText|content|description|message|header|subTitle|emptyText|btnText|confirmText|cancelButtonText|okButtonText|tip|notation|name|addonBefore|addonAfter|suffix|prefix|menu|optionLabel)\s*[=:]\s*(['"`])(?:(?!\1)[^\\])*?\p{Script=Han}/u
const NOTIFY_RE =
  /(?:window\.)?(?:message|notification|modal|Modal|toast|Toast|notify|antdMessage|App\.useApp)\s*\.\s*(?:success|error|warning|warn|info|open|confirm|loading|destroy)\s*\(/u
const JSX_TEXT_RE = />\s*[^<>{}]*\p{Script=Han}[^<>{}]*</u
const STRING_RE = /(['"`])(?:(?!\1)[^\\])*?\p{Script=Han}(?:(?!\1)[^\\])*?\1/u

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue
      walk(full, acc)
    } else if (/\.(tsx|ts)$/.test(entry.name) && !SKIP_RE.test(full)) {
      acc.push(full)
    }
  }
  return acc
}

function classify(line) {
  if (NOTIFY_RE.test(line)) return 'notify'
  if (ATTR_RE.test(line)) return 'attr'
  if (JSX_TEXT_RE.test(line)) return 'jsx'
  if (STRING_RE.test(line)) return 'string'
  return 'other'
}

// 提取该行里第一个含中文的「片段」用于展示
function snippet(line) {
  const s = line.match(STRING_RE)
  if (s) return s[0].length > 60 ? s[0].slice(0, 57) + '…' : s[0]
  const j = line.match(JSX_TEXT_RE)
  if (j) {
    const t = j[0].replace(/^>\s*/, '').replace(/<.*$/, '').trim()
    return t.length > 60 ? t.slice(0, 57) + '…' : t
  }
  const t = line.trim()
  return t.length > 70 ? t.slice(0, 67) + '…' : t
}

const files = walk(ROOT)
const results = [] // { file, area, line, cat, snippet }
const catCount = {}
const areaCount = {}

for (const file of files) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  const area = rel.split('/').slice(0, 2).join('/')
  const isPrompt = PROMPT_FILE_RE.test('/' + rel)
  const isTsx = rel.endsWith('.tsx')
  const text = fs.readFileSync(file, 'utf8')
  const lines = text.split(/\r?\n/)
  let inBlockComment = false
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]
    // 处理块注释状态
    if (inBlockComment) {
      const end = line.indexOf('*/')
      if (end === -1) continue
      line = line.slice(end + 2)
      inBlockComment = false
    }
    // 去掉本行内的块注释 /* ... */
    line = line.replace(/\/\*.*?\*\//g, '')
    const openBlock = line.indexOf('/*')
    if (openBlock !== -1 && line.indexOf('*/', openBlock) === -1) {
      inBlockComment = true
      line = line.slice(0, openBlock)
    }
    if (!HAN.test(line) && !HAN_G.test(line)) continue
    const trimmed = line.trim()
    // 纯注释行
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue
    // 去掉行尾注释（避免 http:// 误伤：// 前需是空白或行首）
    const noComment = line.replace(/(^|\s)\/\/.*$/, '$1')
    if (!HAN.test(noComment)) continue
    // 跳过纯日志
    if (/^\s*(console|logger|Logger)\s*\./.test(noComment) && !/(message|modal|notification)\./.test(noComment))
      continue
    if (!HAN.test(noComment)) continue
    const cat = classify(noComment)
    results.push({ rel, area, line: i + 1, cat, snippet: snippet(noComment), isPrompt, isTsx })
    catCount[cat] = (catCount[cat] || 0) + 1
    areaCount[area] = (areaCount[area] || 0) + 1
  }
}

// 分层
const tierA = results.filter((r) => !r.isPrompt && (r.cat === 'attr' || r.cat === 'jsx' || r.cat === 'notify'))
const tierB = results.filter((r) => !r.isPrompt && (r.cat === 'string' || r.cat === 'other'))
const tierC = results.filter((r) => r.isPrompt)

function groupByFile(list) {
  const m = new Map()
  for (const r of list) {
    if (!m.has(r.rel)) m.set(r.rel, [])
    m.get(r.rel).push(r)
  }
  return [...m.entries()].sort((a, b) => b[1].length - a[1].length)
}

function detailSection(title, list) {
  let s = ''
  for (const [rel, items] of groupByFile(list)) {
    s += `### ${rel}  （${items.length}）\n\n| 行 | 类别 | 片段 |\n|---|---|---|\n`
    for (const it of items.sort((a, b) => a.line - b.line)) {
      const snip = it.snippet.replace(/\|/g, '\\|')
      s += `| ${it.line} | ${it.cat} | ${snip} |\n`
    }
    s += `\n`
  }
  return s
}

let md = `# Renderer 写死中文审计清单\n\n`
md += `> 自动生成（scripts/i18n-audit.mjs），仅供 i18n 排查，**不改任何源码**。已跳过：注释、console/logger、测试文件、语言文件本身。\n\n`
md += `## 总览\n\n`
md += `| 层级 | 含义 | 命中 | 文件 |\n|---|---|---|---|\n`
md += `| **A · 高置信 UI** | 属性/JSX文本/命令式提示，且非提示·服务文件 → **应当 i18n** | ${tierA.length} | ${new Set(tierA.map((r) => r.rel)).size} |\n`
md += `| **B · 待审 UI 字符串** | .ts(x) 里其它中文字符串，需人工判断是否用户可见 | ${tierB.length} | ${new Set(tierB.map((r) => r.rel)).size} |\n`
md += `| **C · 提示/服务/逻辑文件** | services / aiCore / *Prompt* / skill / store 等，多为 AI 提示词与内部串，**默认不 i18n** | ${tierC.length} | ${new Set(tierC.map((r) => r.rel)).size} |\n`
md += `\n建议优先处理 **A 层**（最贴近用户、最安全），B 层逐文件审，C 层默认跳过。\n\n`

md += `### A 层按区域（top 25）\n\n| 区域 | 数量 |\n|---|---|\n`
const aArea = {}
for (const r of tierA) aArea[r.area] = (aArea[r.area] || 0) + 1
for (const [a, n] of Object.entries(aArea)
  .sort((x, y) => y[1] - x[1])
  .slice(0, 25))
  md += `| ${a} | ${n} |\n`

md += `\n---\n\n## A 层 · 高置信 UI（应当 i18n）\n\n`
md += detailSection('A', tierA)
md += `\n---\n\n## B 层 · 待审 UI 字符串（人工判断）\n\n`
md += detailSection('B', tierB)
md += `\n---\n\n## C 层 · 提示/服务/逻辑文件（默认不 i18n，仅文件级汇总）\n\n`
md += `| 文件 | 命中 |\n|---|---|\n`
for (const [rel, items] of groupByFile(tierC)) md += `| ${rel} | ${items.length} |\n`

fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, md, 'utf8')
console.log(`files scanned: ${files.length}, total hits: ${results.length}`)
console.log(`A 高置信UI: ${tierA.length} (${new Set(tierA.map((r) => r.rel)).size} files)`)
console.log(`B 待审字符串: ${tierB.length} (${new Set(tierB.map((r) => r.rel)).size} files)`)
console.log(`C 提示/服务: ${tierC.length} (${new Set(tierC.map((r) => r.rel)).size} files)`)
console.log(`report -> ${path.relative(process.cwd(), OUT)}`)
