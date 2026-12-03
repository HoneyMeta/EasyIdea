/** Class-name joining and colour helpers for avatars and tags. */
import type { HexColor } from '@renderer/types'
import { isHexColor } from '@renderer/types'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

type ClassInput = string | number | boolean | undefined | null | ClassFlags | ClassList
type ClassFlags = Record<string, any>
interface ClassList extends Array<ClassInput> {}

/**
 * Joins class names: strings and numbers are kept, arrays are flattened,
 * object keys are kept when their value is truthy, falsy values are skipped.
 */
export function classNames(...inputs: ClassInput[]): string {
  const out: string[] = []
  const visit = (value: ClassInput) => {
    if (!value) return
    if (typeof value === 'string' || typeof value === 'number') out.push(String(value))
    else if (Array.isArray(value)) {
      const nested = classNames(...value)
      if (nested) out.push(nested)
    } else if (typeof value === 'object') {
      for (const [name, on] of Object.entries(value)) if (on) out.push(name)
    }
  }
  inputs.forEach(visit)
  return out.filter(Boolean).join(' ')
}

/** Tailwind-aware join: later utilities win over conflicting earlier ones. */
export const cn = (...inputs: ClassInput[]) => twMerge(clsx(inputs))

const assertHex = (value: string) => {
  if (!isHexColor(value)) throw new Error(`Invalid hex color string: ${value}`)
}

const channels = (hex: HexColor): [number, number, number] => {
  assertHex(hex)
  const digits = hex.startsWith('#') ? hex.slice(1) : hex
  return [0, 2, 4].map((at) => parseInt(digits.slice(at, at + 2), 16)) as [number, number, number]
}

/** WCAG relative luminance of an sRGB colour given as 0-255 channels. */
const luminance = (rgb: [number, number, number]) => {
  const linear = (channel: number) => {
    const c = channel / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const [r, g, b] = rgb.map(linear)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/**
 * A stable colour for a character (e.g. an avatar initial): three steps of
 * a linear congruential generator seeded with its UTF-16 code.
 */
export const generateColorFromChar = (initial: string): HexColor => {
  const MODULUS = 2 ** 32
  const step = (x: number) => (1664525 * x + 1013904223) % MODULUS
  const r = step(initial.charCodeAt(0))
  const g = step(r)
  const b = step(g)
  const hex = (x: number) =>
    Math.floor((x / MODULUS) * 256)
      .toString(16)
      .padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

/** Black or white text, whichever reads better on `backgroundColor`. */
export const getForegroundColor = (background: HexColor): HexColor =>
  luminance(channels(background)) > 0.179 ? '#000000' : '#FFFFFF'
