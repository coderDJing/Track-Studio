export type PlaybackSeekUnit = 'seconds' | 'bars'
export type PlaybackSeekStep = { unit: PlaybackSeekUnit; value: number }

export const MAX_PLAYBACK_SEEK_BARS = 64
export const DEFAULT_PLAYBACK_SEEK: Readonly<PlaybackSeekSettings> = {
  fastForwardTime: 10,
  fastBackwardTime: -5,
  fastForwardUnit: 'seconds',
  fastBackwardUnit: 'seconds',
  fastForwardBars: 8,
  fastBackwardBars: 4
}

export type PlaybackSeekSettings = {
  fastForwardTime: number
  fastBackwardTime: number
  fastForwardUnit: PlaybackSeekUnit
  fastBackwardUnit: PlaybackSeekUnit
  fastForwardBars: number
  fastBackwardBars: number
}

export function normalizePlaybackSeekBars(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return
  return Math.min(MAX_PLAYBACK_SEEK_BARS, Math.max(1, Math.trunc(value)))
}

// 旧设置把快退秒数存为负值。按钮与设置显示正值，真正跳转时再按方向加减。
export function resolvePlaybackSeekStep(
  setting: Partial<PlaybackSeekSettings>,
  direction: -1 | 1
): PlaybackSeekStep {
  const forward = direction === 1
  const unit = forward ? setting.fastForwardUnit : setting.fastBackwardUnit
  if (unit === 'bars') {
    const key = forward ? 'fastForwardBars' : 'fastBackwardBars'
    return { unit, value: normalizePlaybackSeekBars(setting[key]) ?? DEFAULT_PLAYBACK_SEEK[key] }
  }
  const key = forward ? 'fastForwardTime' : 'fastBackwardTime'
  const seconds = setting[key]
  return {
    unit: 'seconds',
    value: Math.abs(seconds && Number.isFinite(seconds) ? seconds : DEFAULT_PLAYBACK_SEEK[key])
  }
}
