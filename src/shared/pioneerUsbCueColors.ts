// Keep the device's RGB when present; a palette/default color is only its
// display representation when the native PCP2 entry has no explicit RGB.
export const pioneerUsbHotCuePalette = [
  '#30d26e',
  '#305aff',
  '#5073ff',
  '#508cff',
  '#50a0ff',
  '#50b4ff',
  '#50b0f2',
  '#50aee8',
  '#45acdb',
  '#00e0ff',
  '#19daf0',
  '#32d2e6',
  '#21b4b9',
  '#20aaa0',
  '#1fa392',
  '#19a08c',
  '#14a584',
  '#14aa7d',
  '#10b176',
  '#30d26e',
  '#37de5a',
  '#3ceb50',
  '#28e214',
  '#7dc13d',
  '#8cc832',
  '#9bd723',
  '#a5e116',
  '#a5dc0a',
  '#aad208',
  '#b4c805',
  '#b4be04',
  '#bab404',
  '#c3af04',
  '#e1aa00',
  '#ffa000',
  '#ff9600',
  '#ff8c00',
  '#ff7500',
  '#e0641b',
  '#e0461e',
  '#e0301e',
  '#e02823',
  '#e62828',
  '#ff376f',
  '#ff2d6f',
  '#ff127b',
  '#f51e8c',
  '#eb2da0',
  '#e637b4',
  '#de44cf',
  '#de448d',
  '#e630b4',
  '#e619dc',
  '#e600ff',
  '#dc00ff',
  '#cc00ff',
  '#b432ff',
  '#b93cff',
  '#c542ff',
  '#aa5aff',
  '#aa72ff',
  '#8272ff',
  '#6473ff'
] as const

export const pioneerUsbHotCueDisplayColor = (index: number, rgb?: string): string =>
  rgb && rgb.toLowerCase() !== '#000000'
    ? rgb.toLowerCase()
    : pioneerUsbHotCuePalette[index] || pioneerUsbHotCuePalette[0]

// PCP2 memory points store only an index. Keep these in the same order as
// memory_color_triplet in rust_package/src/pioneer_cues.rs (1–8, 0 = no color).
const memoryColors = [
  ['pink', '#ff7ab6'],
  ['red', '#ff4b57'],
  ['orange', '#ff9a3d'],
  ['yellow', '#ffd34d'],
  ['green', '#41d36f'],
  ['aqua', '#3fd7d3'],
  ['blue', '#4a78ff'],
  ['purple', '#c26bff']
] as const

const rgb = (hex: string) => Number.parseInt(hex.slice(1), 16)
const memoryPalette = memoryColors.map(([, hex]) => rgb(hex))
const hotPalette = pioneerUsbHotCuePalette.slice(1).map(rgb)

type CueColor = { colorIndex?: number; color?: string; source?: string }

export function pioneerUsbMemoryCueDisplayColor(index: number) {
  const entry = memoryColors[index - 1]
  return { colorName: entry?.[0], color: entry?.[1] }
}

// Index-only definitions can reach the deck before an ANLZ round trip.
// Do not reinterpret the palettes of other libraries or treat 0 as a custom color.
export function pioneerCueIndexedColor(cue: CueColor, hot: boolean) {
  const index = cue.colorIndex
  if (cue.source && cue.source !== 'rekordbox') return
  if (index === undefined || !Number.isInteger(index) || index < 1) return
  return hot ? pioneerUsbHotCuePalette[index] : memoryColors[index - 1]?.[1]
}

export const isPioneerUsbDefaultHotColor = (cue: CueColor) =>
  cue.source === 'rekordbox' &&
  !cue.colorIndex &&
  cue.color?.toLowerCase() === pioneerUsbHotCuePalette[0]

/** Resolve local RGB-only points. Explicit 0 clears the color, omission preserves a template. */
export function pioneerUsbCueColorIndex(cue: CueColor, hot: boolean) {
  if (cue.colorIndex !== undefined || cue.color === undefined) return cue.colorIndex
  if (!/^#[0-9a-f]{6}$/i.test(cue.color)) throw new Error('无效 Cue 颜色')
  // A native Hot Cue with index zero can still have RGB, including a display-only
  // default supplied by the reader. Never infer a new index for these records.
  if (hot && (cue.source === 'rekordbox' || cue.color === '#000000')) return undefined
  const palette = hot ? hotPalette : memoryPalette
  const input = rgb(cue.color)
  let closest = 0
  let distance = Infinity
  // Match the nearest display color in 8-bit RGB. Ties keep the lower index.
  for (let i = 0; i < palette.length; i++) {
    const candidate = palette[i]
    const r = (input >> 16) - (candidate >> 16)
    const g = ((input >> 8) & 255) - ((candidate >> 8) & 255)
    const b = (input & 255) - (candidate & 255)
    const diff = r * r + g * g + b * b
    if (diff < distance) {
      closest = i + 1
      distance = diff
    }
  }
  return closest
}
