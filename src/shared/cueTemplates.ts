import { HOT_CUE_SLOT_COUNT } from './hotCues'

export const CUE_ANCHORS = [
  'start',
  'end',
  'downbeat',
  'intro',
  'groove',
  'build',
  'drop',
  'breakdown',
  'bridge',
  'outro'
] as const
export type CueAnchor = (typeof CUE_ANCHORS)[number]
export type CuePosition = {
  anchor: CueAnchor
  occurrence: 1 | 2 | 3 | 'last' | 'each'
  edge: 'start' | 'end'
  offset: number
  unit: 'bars' | 'beats'
}
export type CueRule = {
  enabled: boolean
  position: CuePosition
  fallback?: CuePosition
  loopBeats?: number
  color: string
  naming: 'default' | 'auto' | 'custom'
  name: string
}
export type CueTemplate = {
  id: string
  name: string
  /** The index is the Hot Cue slot. Disabled slots keep their position. */
  hot: CueRule[]
  memory: CueRule[]
}

export const CUE_LOOP_BEATS = [
  1 / 64,
  1 / 32,
  1 / 16,
  1 / 8,
  1 / 4,
  1 / 2,
  1,
  2,
  4,
  8,
  16,
  32,
  64,
  128,
  256,
  512
]
export const CUE_TEMPLATE_MAX_OFFSET = 4096
export const CUE_TEMPLATE_MAX_MEMORY_RULES = 64
export const CUE_TEMPLATE_MAX_NAME = 64

type RecordValue = Record<string, unknown>
const isRecord = (value: unknown): value is RecordValue =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const isPosition = (value: unknown, allowEach: boolean): value is CuePosition =>
  isRecord(value) &&
  value.fallback === undefined &&
  CUE_ANCHORS.some((anchor) => value.anchor === anchor) &&
  ((value.anchor !== 'start' && value.anchor !== 'end' && value.anchor !== 'downbeat') ||
    (value.occurrence === 1 && value.edge === 'start')) &&
  (value.occurrence === 1 ||
    value.occurrence === 2 ||
    value.occurrence === 3 ||
    value.occurrence === 'last' ||
    (allowEach && value.occurrence === 'each')) &&
  (value.edge === 'start' || (value.edge === 'end' && value.anchor !== 'drop')) &&
  typeof value.offset === 'number' &&
  Number.isInteger(value.offset) &&
  Math.abs(value.offset) <= CUE_TEMPLATE_MAX_OFFSET &&
  (value.unit === 'bars' || value.unit === 'beats')

const isCueRule = (value: unknown, allowEach: boolean): value is CueRule =>
  isRecord(value) &&
  typeof value.enabled === 'boolean' &&
  isPosition(value.position, allowEach) &&
  (value.fallback === undefined || isPosition(value.fallback, false)) &&
  (value.loopBeats === undefined ||
    (typeof value.loopBeats === 'number' && CUE_LOOP_BEATS.includes(value.loopBeats))) &&
  typeof value.color === 'string' &&
  /^#[a-f0-9]{6}$/i.test(value.color) &&
  (value.naming === 'default' || value.naming === 'auto' || value.naming === 'custom') &&
  typeof value.name === 'string' &&
  value.name.length <= CUE_TEMPLATE_MAX_NAME

export const isCueTemplate = (value: unknown): value is CueTemplate =>
  isRecord(value) &&
  typeof value.id === 'string' &&
  value.id.length <= 128 &&
  value.id.trim().length > 0 &&
  typeof value.name === 'string' &&
  value.name.length <= CUE_TEMPLATE_MAX_NAME &&
  value.name.trim().length > 0 &&
  Array.isArray(value.hot) &&
  value.hot.length === HOT_CUE_SLOT_COUNT &&
  Array.from(value.hot).every((rule) => isCueRule(rule, false)) &&
  Array.isArray(value.memory) &&
  value.memory.length <= CUE_TEMPLATE_MAX_MEMORY_RULES &&
  Array.from(value.memory).every((rule) => isCueRule(rule, true))

export const createCuePosition = (anchor: CueAnchor = 'drop'): CuePosition => ({
  anchor,
  occurrence: 1,
  edge: 'start',
  offset: 0,
  unit: 'bars'
})

const green = '#20c997'
const blue = '#2f80ed'
const purple = '#9b51e0'
const red = '#eb5757'
const orange = '#f2994a'
const yellow = '#f2c94c'

export const createCueRule = (): CueRule => ({
  enabled: true,
  position: createCuePosition(),
  color: red,
  naming: 'auto',
  name: ''
})

export const createCueTemplate = (id: string, name: string): CueTemplate => ({
  id,
  name,
  hot: Array.from({ length: HOT_CUE_SLOT_COUNT }, () => ({ ...createCueRule(), enabled: false })),
  memory: []
})

const rule = (
  color: string,
  anchor: CueAnchor,
  offset = 0,
  occurrence: CuePosition['occurrence'] = 1
): CueRule => ({
  ...createCueRule(),
  color,
  position: { ...createCuePosition(anchor), offset, occurrence }
})

const firstBar = () => rule(green, 'downbeat')
const outro = (): CueRule => ({
  ...rule(orange, 'outro'),
  fallback: { ...createCuePosition('end'), offset: -32 }
})

export const BUILTIN_CUE_TEMPLATES: CueTemplate[] = [
  {
    id: 'standard',
    name: '标准打点',
    hot: [
      firstBar(),
      rule(blue, 'drop', -32),
      rule(purple, 'drop', -16),
      rule(red, 'drop'),
      rule(blue, 'drop', -32, 2),
      rule(purple, 'drop', -16, 2),
      rule(red, 'drop', 0, 2),
      outro()
    ],
    memory: []
  },
  {
    id: 'minimal',
    name: '极简打点',
    hot: [
      firstBar(),
      rule(red, 'drop'),
      rule(red, 'drop', 0, 2),
      rule(orange, 'outro'),
      ...Array.from({ length: 4 }, () => ({ ...createCueRule(), enabled: false }))
    ],
    memory: []
  },
  {
    id: 'longMix',
    name: '长混音',
    hot: [
      firstBar(),
      rule(blue, 'drop', -64),
      rule(blue, 'drop', -32),
      rule(red, 'drop'),
      rule(purple, 'breakdown'),
      rule(red, 'drop', 0, 'last'),
      rule(yellow, 'end', -64),
      { ...rule(orange, 'end', -32), loopBeats: 32 }
    ],
    memory: []
  },
  {
    ...createCueTemplate('memory', 'Memory Cue 辅助'),
    memory: [
      firstBar(),
      rule(blue, 'drop', -32, 'each'),
      rule(purple, 'drop', -16, 'each'),
      rule(red, 'drop', 0, 'each'),
      rule(yellow, 'breakdown', 0, 'each'),
      rule(orange, 'outro')
    ]
  }
]
