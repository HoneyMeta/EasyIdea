/** Unit conversions and font tables shared by rendering and the formatting UI. */

export const PX_PER_INCH = 96
export const TWIPS_PER_INCH = 1440
export const EMU_PER_INCH = 914400
export const EMU_PER_PX = EMU_PER_INCH / PX_PER_INCH

export const twipsToPx = (twips: number): number => (twips * PX_PER_INCH) / TWIPS_PER_INCH
export const pxToTwips = (px: number): number => Math.round((px * TWIPS_PER_INCH) / PX_PER_INCH)
export const emuToPx = (emu: number): number => emu / EMU_PER_PX
export const pxToEmu = (px: number): number => Math.round(px * EMU_PER_PX)
export const halfPointsToPx = (halfPoints: number): number => (halfPoints / 2) * (PX_PER_INCH / 72)
export const pointsToTwips = (pt: number): number => Math.round(pt * 20)
export const twipsToCm = (twips: number): number => (twips / TWIPS_PER_INCH) * 2.54
export const cmToTwips = (cm: number): number => Math.round((cm / 2.54) * TWIPS_PER_INCH)

/** Chinese font size names (字号) → points. */
export const CHINESE_FONT_SIZES: ReadonlyArray<{ name: string; pt: number }> = [
  { name: '初号', pt: 42 },
  { name: '小初', pt: 36 },
  { name: '一号', pt: 26 },
  { name: '小一', pt: 24 },
  { name: '二号', pt: 22 },
  { name: '小二', pt: 18 },
  { name: '三号', pt: 16 },
  { name: '小三', pt: 15 },
  { name: '四号', pt: 14 },
  { name: '小四', pt: 12 },
  { name: '五号', pt: 10.5 },
  { name: '小五', pt: 9 },
  { name: '六号', pt: 7.5 },
  { name: '小六', pt: 6.5 },
  { name: '七号', pt: 5.5 },
  { name: '八号', pt: 5 }
]

export const POINT_FONT_SIZES: readonly number[] = [
  5, 5.5, 6.5, 7.5, 8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 42, 48, 72
]

/** Display label for a size in half-points: Chinese name when it matches exactly, else points. */
export function fontSizeLabel(halfPoints: number | undefined, preferChinese = true): string {
  if (!halfPoints) return ''
  const pt = halfPoints / 2
  if (preferChinese) {
    const named = CHINESE_FONT_SIZES.find((entry) => entry.pt === pt)
    if (named) return named.name
  }
  return String(pt)
}

/** Parse user input like "小四", "12", "10.5", "12pt" into half-points. */
export function parseFontSize(input: string): number | null {
  const value = input.trim()
  const named = CHINESE_FONT_SIZES.find((entry) => entry.name === value)
  if (named) return Math.round(named.pt * 2)
  const numeric = Number.parseFloat(value.replace(/pt$/i, ''))
  if (!Number.isFinite(numeric) || numeric <= 0 || numeric > 1638) return null
  return Math.round(numeric * 2)
}

/** Next/previous size in the standard ladder (grow/shrink font). */
export function stepFontSize(halfPoints: number, direction: 1 | -1): number {
  const pt = halfPoints / 2
  const ladder = POINT_FONT_SIZES
  if (direction > 0) {
    const next = ladder.find((size) => size > pt)
    return Math.round((next ?? pt + 2) * 2)
  }
  const prev = [...ladder].reverse().find((size) => size < pt)
  return Math.max(2, Math.round((prev ?? Math.max(1, pt - 1)) * 2))
}

export interface FontOption {
  /** Name written to the document (w:rFonts). */
  value: string
  /** Name shown in the UI. */
  label: string
  eastAsia: boolean
}

export const FONT_OPTIONS: readonly FontOption[] = [
  { value: '宋体', label: '宋体', eastAsia: true },
  { value: '黑体', label: '黑体', eastAsia: true },
  { value: '楷体', label: '楷体', eastAsia: true },
  { value: '仿宋', label: '仿宋', eastAsia: true },
  { value: '微软雅黑', label: '微软雅黑', eastAsia: true },
  { value: '等线', label: '等线', eastAsia: true },
  { value: 'Times New Roman', label: 'Times New Roman', eastAsia: false },
  { value: 'Arial', label: 'Arial', eastAsia: false },
  { value: 'Calibri', label: 'Calibri', eastAsia: false },
  { value: 'Cambria', label: 'Cambria', eastAsia: false },
  { value: 'Cambria Math', label: 'Cambria Math', eastAsia: false },
  { value: 'Courier New', label: 'Courier New', eastAsia: false }
]

/** CSS family aliases so Chinese font names resolve on Windows/macOS. */
const FONT_ALIASES: Record<string, string[]> = {
  宋体: ['SimSun', '宋体', 'Songti SC', 'STSong'],
  simsun: ['SimSun', '宋体', 'Songti SC'],
  新宋体: ['NSimSun', '新宋体', 'SimSun'],
  黑体: ['SimHei', '黑体', 'Heiti SC', 'STHeiti'],
  simhei: ['SimHei', '黑体', 'Heiti SC'],
  楷体: ['KaiTi', '楷体', 'Kaiti SC', 'STKaiti'],
  楷体_gb2312: ['KaiTi_GB2312', 'KaiTi', '楷体'],
  kaiti: ['KaiTi', '楷体', 'Kaiti SC'],
  仿宋: ['FangSong', '仿宋', 'STFangsong'],
  仿宋_gb2312: ['FangSong_GB2312', 'FangSong', '仿宋'],
  fangsong: ['FangSong', '仿宋', 'STFangsong'],
  微软雅黑: ['Microsoft YaHei', '微软雅黑', 'PingFang SC'],
  'microsoft yahei': ['Microsoft YaHei', '微软雅黑', 'PingFang SC'],
  等线: ['DengXian', '等线'],
  'dengxian light': ['DengXian Light', 'DengXian'],
  '等线 light': ['DengXian Light', '等线 Light', 'DengXian'],
  dengxian: ['DengXian', '等线']
}

const GENERIC_FAMILIES = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui'])

function quoteFamily(name: string): string {
  return GENERIC_FAMILIES.has(name) ? name : `"${name.replace(/"/g, '')}"`
}

/** Office's default theme fonts, for documents without a theme part. */
const DEFAULT_THEME_FONTS: Record<string, string> = {
  majorAscii: 'Calibri Light',
  majorHAnsi: 'Calibri Light',
  majorEastAsia: '等线 Light',
  majorBidi: 'Times New Roman',
  minorAscii: 'Calibri',
  minorHAnsi: 'Calibri',
  minorEastAsia: '等线',
  minorBidi: 'Arial'
}

/**
 * Word's "single" line height as a multiple of the font size, for common Latin fonts: the font's
 * Windows ascent + descent (+ external leading) over its em, as GDI reports it to Word. A fixed
 * factor is too tall for fonts such as Cambria or Times New Roman and makes pages overflow.
 */
const WORD_SINGLE_LINE_FACTORS: Record<string, number> = {
  calibri: 1.2207,
  'calibri light': 1.2207,
  cambria: 1.1724,
  'times new roman': 1.1499,
  arial: 1.1499,
  helvetica: 1.1499,
  georgia: 1.1362,
  'courier new': 1.1328,
  verdana: 1.2153,
  tahoma: 1.2075,
  'segoe ui': 1.3301
}

/**
 * Word's "single" line height for lines with CJK characters, by East-Asian font (measured in Word:
 * 12 pt text, line pitch / 12). Unknown fonts fall back to SimSun's 1.3, the font Word substitutes.
 */
const WORD_CJK_LINE_FACTORS: Record<string, number> = {
  宋体: 1.3,
  simsun: 1.3,
  新宋体: 1.3,
  nsimsun: 1.3,
  黑体: 1.3,
  simhei: 1.3,
  楷体: 1.3,
  kaiti: 1.3,
  楷体_gb2312: 1.3,
  仿宋: 1.3,
  fangsong: 1.3,
  仿宋_gb2312: 1.3,
  等线: 1.35,
  dengxian: 1.35,
  '等线 light': 1.35,
  'dengxian light': 1.35,
  微软雅黑: 1.7167,
  'microsoft yahei': 1.7167
}

export const CJK_FALLBACK_LINE_FACTOR = 1.3

export function wordCjkLineFactor(name: string | null | undefined, themeFonts?: Record<string, string>): number {
  if (!name) return CJK_FALLBACK_LINE_FACTOR
  return WORD_CJK_LINE_FACTORS[resolveThemeFont(name, themeFonts).trim().toLowerCase()] ?? CJK_FALLBACK_LINE_FACTOR
}

/** Word's single-line factor for a (possibly theme-referenced) font, or undefined when unknown. */
export function wordSingleLineFactor(
  name: string | null | undefined,
  themeFonts?: Record<string, string>
): number | undefined {
  if (!name) return undefined
  return WORD_SINGLE_LINE_FACTORS[resolveThemeFont(name, themeFonts).trim().toLowerCase()]
}

/** Theme font name of a "theme:<name>" reference, or null for a plain font name. */
export function themeFontKey(name: string | null | undefined): string | null {
  if (!name?.startsWith('theme:')) return null
  const key = name.slice(6)
  return /^\w+$/.test(key) ? key : 'minorAscii'
}

/** The font a theme reference stands for (document theme first, Office default otherwise). */
export function resolveThemeFont(name: string, themeFonts?: Record<string, string>): string {
  const key = themeFontKey(name)
  if (!key) return name
  return themeFonts?.[key] ?? DEFAULT_THEME_FONTS[key] ?? DEFAULT_THEME_FONTS.minorAscii
}

/** CSS custom properties that carry the document's theme fonts (set on the editor root). */
export function themeFontVars(themeFonts?: Record<string, string>): Record<string, string> {
  const vars: Record<string, string> = {}
  for (const key of Object.keys(DEFAULT_THEME_FONTS)) {
    vars[`--docx-theme-${key}`] = cssFontList(resolveThemeFont(`theme:${key}`, themeFonts))
  }
  return vars
}

/** Quoted CSS family list (with platform aliases) for one Word font name. */
export function cssFontList(name: string): string {
  const themeKey = themeFontKey(name)
  if (themeKey) {
    // resolved per editor through a variable on the editor root (documents differ in theme)
    return `var(--docx-theme-${themeKey}, ${cssFontList(resolveThemeFont(name))})`
  }
  const aliases = FONT_ALIASES[name.toLowerCase()] ?? FONT_ALIASES[name] ?? [name]
  return aliases.map(quoteFamily).join(', ')
}

/**
 * CSS font-family for a run: the Latin font first, then the East-Asian font, so Latin glyphs come
 * from the ascii font and CJK glyphs fall through to the East-Asian font, like Word does.
 */
export function cssFontFamily(latin?: string, eastAsia?: string): string | undefined {
  if (!latin && !eastAsia) return undefined
  const names: string[] = []
  const push = (name?: string): void => {
    if (!name) return
    const aliases = FONT_ALIASES[name.toLowerCase()] ?? FONT_ALIASES[name] ?? [name]
    for (const alias of aliases) if (!names.includes(alias)) names.push(alias)
  }
  push(latin)
  push(eastAsia)
  names.push('serif')
  return names.map(quoteFamily).join(', ')
}

/** font-family that reads the Latin / East-Asian lists from CSS variables set by ancestors. */
export const FONT_FAMILY_FROM_VARS = 'var(--docx-font-latin, serif), var(--docx-font-ea, serif), serif'

/** Word highlight colour names → CSS colours. */
export const HIGHLIGHT_COLORS: Record<string, string> = {
  yellow: '#ffff00',
  green: '#00ff00',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  blue: '#0000ff',
  red: '#ff0000',
  darkBlue: '#000080',
  darkCyan: '#008080',
  darkGreen: '#008000',
  darkMagenta: '#800080',
  darkRed: '#800000',
  darkYellow: '#808000',
  darkGray: '#808080',
  lightGray: '#c0c0c0',
  black: '#000000',
  white: '#ffffff'
}

export function cssColor(value: string | undefined): string | undefined {
  if (!value || value === 'auto') return undefined
  return /^[0-9a-f]{6}$/i.test(value) ? `#${value}` : value
}

/** Page sizes in twips for the page setup dialog. */
export const PAGE_SIZES: ReadonlyArray<{ id: string; width: number; height: number }> = [
  { id: 'A4', width: 11906, height: 16838 },
  { id: 'A3', width: 16838, height: 23811 },
  { id: 'A5', width: 8391, height: 11906 },
  { id: 'B5', width: 9978, height: 14173 },
  { id: 'Letter', width: 12240, height: 15840 },
  { id: 'Legal', width: 12240, height: 20160 },
  { id: '16K', width: 10433, height: 14742 }
]

/** Format a page number per section numbering format. */
export function formatPageNumber(n: number, format?: string): string {
  switch (format) {
    case 'lowerRoman':
      return toRoman(n).toLowerCase()
    case 'upperRoman':
      return toRoman(n)
    case 'lowerLetter':
      return toLetters(n).toLowerCase()
    case 'upperLetter':
      return toLetters(n)
    case 'chineseCounting':
    case 'chineseCountingThousand':
    case 'ideographTraditional':
      return toChineseCount(n)
    case 'numberInDash':
      return `- ${n} -`
    default:
      return String(n)
  }
}

export function toRoman(n: number): string {
  if (n <= 0 || n >= 4000) return String(n)
  const table: Array<[number, string]> = [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I']
  ]
  let rest = n
  let out = ''
  for (const [value, glyph] of table) {
    while (rest >= value) {
      out += glyph
      rest -= value
    }
  }
  return out
}

export function toLetters(n: number): string {
  if (n <= 0) return String(n)
  const letter = String.fromCharCode(65 + ((n - 1) % 26))
  return letter.repeat(Math.floor((n - 1) / 26) + 1)
}

const CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']

export function toChineseCount(n: number): string {
  if (n < 0 || n >= 100000) return String(n)
  if (n < 10) return CN_DIGITS[n]
  const units = ['', '十', '百', '千', '万']
  const digits = String(n).split('').map(Number)
  let out = ''
  let zero = false
  digits.forEach((digit, index) => {
    const unit = units[digits.length - 1 - index]
    if (digit === 0) {
      zero = true
      return
    }
    if (zero && out) out += '零'
    zero = false
    out += CN_DIGITS[digit] + unit
  })
  return out.startsWith('一十') ? out.slice(1) : out
}

/** Wingdings code points (0x20–0xFF, also at U+F020–U+F0FF) commonly used as bullets/marks. */
const WINGDINGS: Record<number, string> = {
  0x21: '✏',
  0x22: '✂',
  0x26: '📖',
  0x2a: '✉',
  0x3e: '✇',
  0x40: '☞',
  0x4a: '☺',
  0x4b: '😐',
  0x4c: '☹',
  0x6c: '●',
  0x6d: '❍',
  0x6e: '■',
  0x6f: '□',
  0x70: '◻',
  0x71: '❑',
  0x72: '❒',
  0x73: '⬧',
  0x74: '⧫',
  0x75: '◆',
  0x76: '❖',
  0x77: '⬥',
  0x78: '⌧',
  0x9f: '•',
  0xa1: '○',
  0xa2: '◯',
  0xa7: '▪',
  0xa8: '◻',
  0xaa: '✦',
  0xab: '★',
  0xd5: '⌫',
  0xd8: '➢',
  0xdf: '⇦',
  0xe0: '⇨',
  0xe8: '➔',
  0xef: '⇦',
  0xf0: '⇨',
  0xfb: '✗',
  0xfc: '✓',
  0xfd: '☒',
  0xfe: '☑'
}

/** Symbol font code points that differ from Latin-1. */
const SYMBOL: Record<number, string> = {
  0x20: ' ',
  0x2d: '−',
  0x61: 'α',
  0x62: 'β',
  0x63: 'χ',
  0x64: 'δ',
  0x65: 'ε',
  0x66: 'φ',
  0x67: 'γ',
  0x68: 'η',
  0x69: 'ι',
  0x6b: 'κ',
  0x6c: 'λ',
  0x6d: 'μ',
  0x6e: 'ν',
  0x6f: 'ο',
  0x70: 'π',
  0x71: 'θ',
  0x72: 'ρ',
  0x73: 'σ',
  0x74: 'τ',
  0x75: 'υ',
  0x77: 'ω',
  0x78: 'ξ',
  0x79: 'ψ',
  0x7a: 'ζ',
  0x44: 'Δ',
  0x46: 'Φ',
  0x47: 'Γ',
  0x4c: 'Λ',
  0x50: 'Π',
  0x51: 'Θ',
  0x53: 'Σ',
  0x57: 'Ω',
  0x58: 'Ξ',
  0x59: 'Ψ',
  0xa3: '≤',
  0xa5: '∞',
  0xa7: '♣',
  0xa8: '♦',
  0xa9: '♥',
  0xaa: '♠',
  0xab: '↔',
  0xac: '←',
  0xad: '↑',
  0xae: '→',
  0xaf: '↓',
  0xb0: '°',
  0xb1: '±',
  0xb3: '≥',
  0xb4: '×',
  0xb5: '∝',
  0xb6: '∂',
  0xb7: '•',
  0xb8: '÷',
  0xb9: '≠',
  0xba: '≡',
  0xbb: '≈',
  0xbc: '…',
  0xc5: '⊕',
  0xc6: '∅',
  0xc7: '∩',
  0xc8: '∪',
  0xce: '∈',
  0xd1: '∇',
  0xd6: '√',
  0xd7: '⋅',
  0xd8: '¬',
  0xd9: '∧',
  0xda: '∨',
  0xdb: '⇔',
  0xde: '⇒',
  0xe0: '◊',
  0xe5: '∑',
  0xf2: '∫'
}

/**
 * Unicode for characters of the Wingdings / Symbol fonts (w:sym, bullets): those fonts put their
 * glyphs at U+F020–U+F0FF (or plain 0x20–0xFF), which other fonts show as boxes or dots.
 * Returns null when the character needs no mapping.
 */
export function symbolFontChar(ch: string, font?: string | null): string | null {
  const code = ch.codePointAt(0) ?? 0
  const pua = code >= 0xf020 && code <= 0xf0ff
  const name = (font ?? '').toLowerCase()
  const wingdings = name === 'wingdings' || (!name && pua)
  const symbol = name === 'symbol'
  if (!pua && !wingdings && !symbol) return null
  if (!pua && code > 0xff) return null
  const low = pua ? code - 0xf000 : code
  if (symbol) return SYMBOL[low] ?? (pua ? String.fromCharCode(low) : null)
  if (wingdings || pua) return WINGDINGS[low] ?? (pua ? '•' : null)
  return null
}
