// 校验：给定文件里用到的静态 t('ns.key') / i18n.t('ns.key') 是否都在 zh-CN.json 存在。
import fs from 'node:fs'
const zh = JSON.parse(fs.readFileSync('src/renderer/src/i18n/locales/zh-CN.json', 'utf8'))
const en = JSON.parse(fs.readFileSync('src/renderer/src/i18n/locales/en-US.json', 'utf8'))
function has(obj, dot) {
  let c = obj
  for (const p of dot.split('.')) {
    if (c && typeof c === 'object' && p in c) c = c[p]
    else return false
  }
  return typeof c === 'string'
}
const files = process.argv.slice(2)
const re = /\b(?:i18n\.)?t\(\s*[`'"]([A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+)[`'"]/g
let total = 0
const missingZh = new Set()
const missingEn = new Set()
for (const f of files) {
  if (!fs.existsSync(f)) continue
  const txt = fs.readFileSync(f, 'utf8')
  let m
  while ((m = re.exec(txt))) {
    const key = m[1]
    total++
    if (!has(zh, key)) missingZh.add(f.split(/[\\/]/).pop() + ' -> ' + key)
    if (!has(en, key)) missingEn.add(f.split(/[\\/]/).pop() + ' -> ' + key)
  }
}
console.log('checked static t() keys:', total)
console.log('missing in zh:', missingZh.size)
for (const x of [...missingZh].slice(0, 60)) console.log('  zh MISSING:', x)
console.log('missing in en:', missingEn.size)
for (const x of [...missingEn].slice(0, 60)) console.log('  en MISSING:', x)
