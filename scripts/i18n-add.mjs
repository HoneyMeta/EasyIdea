// 把新 i18n key 合并进 zh-CN.json / en-US.json。
// 用法: node scripts/i18n-add.mjs <fragment.json>
// fragment.json 形如:
//   { "settings.troubleshooting.title": { "zh": "问题与处理", "en": "Troubleshooting" }, ... }
// 两个语言文件本就深度按键排序，本脚本写回时同样深度排序，故 diff 只显示新增 key。
import fs from 'node:fs'
import path from 'node:path'

const fragPath = process.argv[2]
if (!fragPath) {
  console.error('usage: node scripts/i18n-add.mjs <fragment.json>')
  process.exit(1)
}
const frag = JSON.parse(fs.readFileSync(fragPath, 'utf8'))

const LOCALES = {
  zh: path.resolve('src/renderer/src/i18n/locales/zh-CN.json'),
  en: path.resolve('src/renderer/src/i18n/locales/en-US.json')
}

function deepSort(v) {
  if (Array.isArray(v)) return v.map(deepSort)
  if (v && typeof v === 'object') {
    const o = {}
    for (const k of Object.keys(v).sort()) o[k] = deepSort(v[k])
    return o
  }
  return v
}

function setPath(obj, dotted, value) {
  const parts = dotted.split('.')
  let cur = obj
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i]
    if (typeof cur[p] !== 'object' || cur[p] === null) {
      if (cur[p] !== undefined) return { conflict: `非对象节点被占用: ${parts.slice(0, i + 1).join('.')}` }
      cur[p] = {}
    }
    cur = cur[p]
  }
  const leaf = parts[parts.length - 1]
  if (cur[leaf] !== undefined) {
    return { existed: true, old: cur[leaf] }
  }
  cur[leaf] = value
  return { added: true }
}

const data = {
  zh: JSON.parse(fs.readFileSync(LOCALES.zh, 'utf8')),
  en: JSON.parse(fs.readFileSync(LOCALES.en, 'utf8'))
}

let added = 0
const conflicts = []
const existed = []
for (const [key, val] of Object.entries(frag)) {
  if (!val || typeof val.zh !== 'string' || typeof val.en !== 'string') {
    conflicts.push(`${key}: 片段缺少 zh/en 字符串`)
    continue
  }
  const rz = setPath(data.zh, key, val.zh)
  const re = setPath(data.en, key, val.en)
  if (rz.conflict || re.conflict) {
    conflicts.push(`${key}: ${rz.conflict || re.conflict}`)
    continue
  }
  if (rz.existed || re.existed) {
    existed.push(`${key} (zh旧=${JSON.stringify(rz.old)} en旧=${JSON.stringify(re.old)})`)
    continue
  }
  added++
}

if (conflicts.length) {
  console.error('❌ 冲突，未写入:')
  for (const c of conflicts) console.error('  ' + c)
  process.exit(2)
}

fs.writeFileSync(LOCALES.zh, JSON.stringify(deepSort(data.zh), null, 2) + '\n', 'utf8')
fs.writeFileSync(LOCALES.en, JSON.stringify(deepSort(data.en), null, 2) + '\n', 'utf8')

console.log(`✅ 新增 ${added} 个 key`)
if (existed.length) {
  console.log(`ℹ️ ${existed.length} 个 key 已存在（跳过，未覆盖）:`)
  for (const e of existed.slice(0, 20)) console.log('  ' + e)
}
