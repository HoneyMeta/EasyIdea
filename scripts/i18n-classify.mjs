// 分类缺失 key：代理新引入（HEAD 里该文件没有此 key）vs 改动前就有的兜底欠账。
// 还标注是否「裸调用」(无第二参兜底) —— 裸+缺失=真断键。
import { execSync } from 'node:child_process'
import fs from 'node:fs'
const zh = JSON.parse(fs.readFileSync('src/renderer/src/i18n/locales/zh-CN.json', 'utf8'))
function has(dot) {
  let c = zh
  for (const p of dot.split('.')) {
    if (c && typeof c === 'object' && p in c) c = c[p]
    else return false
  }
  return typeof c === 'string'
}
const files = process.argv.slice(2)
const reAny = /\b(?:i18n\.)?t\(\s*[`'"]([A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+)[`'"]\s*([,)])/g
const introducedBare = [],
  introducedFallback = [],
  preexisting = []
for (const f of files) {
  if (!fs.existsSync(f)) continue
  const cur = fs.readFileSync(f, 'utf8')
  let head = ''
  try {
    head = execSync(`git show HEAD:${f.replace(/\\/g, '/')}`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] })
  } catch {
    head = ''
  }
  const seen = new Set()
  let m
  while ((m = reAny.exec(cur))) {
    const key = m[1],
      bare = m[2] === ')'
    if (has(key)) continue
    const id = f + '|' + key
    if (seen.has(id)) continue
    seen.add(id)
    const inHead = head.includes(`'${key}'`) || head.includes('"' + key + '"') || head.includes('`' + key + '`')
    const rec = `${f.split(/[\\/]/).pop()} -> ${key}${bare ? '  [裸]' : ''}`
    if (inHead) preexisting.push(rec)
    else if (bare) introducedBare.push(rec)
    else introducedFallback.push(rec)
  }
}
console.log('### 代理新引入·裸调用（真断键，必须修）:', introducedBare.length)
introducedBare.forEach((x) => console.log('  ' + x))
console.log('### 代理新引入·带兜底（能用但未进语言文件，应补）:', introducedFallback.length)
introducedFallback.forEach((x) => console.log('  ' + x))
console.log('### 改动前就有的兜底欠账（最后统一补）:', preexisting.length)
preexisting.forEach((x) => console.log('  ' + x))
