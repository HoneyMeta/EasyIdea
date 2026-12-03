/**
 * Basic shape presets
 */
export interface ShapePreset {
  name: string
  viewBox: [number, number]
  path: string
}

export const BASIC_SHAPES: ShapePreset[] = [
  { name: '矩形', viewBox: [100, 100], path: 'M 0 0 L 100 0 L 100 100 L 0 100 Z' },
  {
    name: '圆角矩形',
    viewBox: [200, 200],
    path: 'M 20 0 L 180 0 Q 200 0 200 20 L 200 180 Q 200 200 180 200 L 20 200 Q 0 200 0 180 L 0 20 Q 0 0 20 0 Z'
  },
  { name: '圆形', viewBox: [100, 100], path: 'M 50 0 A 50 50 0 1 1 50 100 A 50 50 0 1 1 50 0 Z' },
  { name: '三角形', viewBox: [100, 100], path: 'M 50 0 L 100 100 L 0 100 Z' },
  { name: '菱形', viewBox: [100, 100], path: 'M 50 0 L 100 50 L 50 100 L 0 50 Z' },
  { name: '五边形', viewBox: [100, 100], path: 'M 50 0 L 97 35 L 79 91 L 21 91 L 3 35 Z' },
  { name: '六边形', viewBox: [100, 100], path: 'M 25 0 L 75 0 L 100 50 L 75 100 L 25 100 L 0 50 Z' },
  { name: '箭头右', viewBox: [100, 100], path: 'M 0 25 L 60 25 L 60 0 L 100 50 L 60 100 L 60 75 L 0 75 Z' },
  {
    name: '星形',
    viewBox: [100, 100],
    path: 'M 50 0 L 61 35 L 98 35 L 68 57 L 79 91 L 50 70 L 21 91 L 32 57 L 2 35 L 39 35 Z'
  }
]
