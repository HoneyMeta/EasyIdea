/**
 * 桌面宠物皮肤（Codex 桌宠开放格式）
 * spritesheet：1536×1872 = 8列(帧) × 9行(状态)，每帧 192×208
 * 行序（官方 hatch-pet 契约）：
 *   0 idle | 1 run-right | 2 run-left | 3 waving | 4 jumping
 *   5 failed | 6 waiting | 7 running | 8 review
 */
export const PET_FRAME_WIDTH = 192
export const PET_FRAME_HEIGHT = 208
export const PET_SHEET_COLUMNS = 8
export const PET_SHEET_ROWS = 9

export type PetPose =
  | 'idle'
  | 'run-right'
  | 'run-left'
  | 'waving'
  | 'jumping'
  | 'failed'
  | 'waiting'
  | 'running'
  | 'review'

export const PET_POSE_ROWS: Record<PetPose, number> = {
  idle: 0,
  'run-right': 1,
  'run-left': 2,
  waving: 3,
  jumping: 4,
  failed: 5,
  waiting: 6,
  running: 7,
  review: 8
}

/** Codex 官方默认动画帧率（TUI model.rs：默认 8fps，pet.json 可 per-animation 覆盖） */
export const PET_DEFAULT_FPS = 8

export type PetAnimationSpecs = Record<string, { fps?: number }>

/** 每帧时长（ms）：皮肤 pet.json 的 animations[pose].fps 优先，否则官方默认 8fps */
export function getPoseFrameDuration(pose: PetPose, specs?: PetAnimationSpecs): number {
  const fps = specs?.[pose]?.fps
  const effectiveFps = typeof fps === 'number' && Number.isFinite(fps) && fps > 0 && fps <= 60 ? fps : PET_DEFAULT_FPS
  return 1000 / effectiveFps
}
