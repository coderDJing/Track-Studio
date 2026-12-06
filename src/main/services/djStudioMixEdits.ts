import { isTrackPitch } from '../../shared/mixtapeTrackPitch'
import path from 'node:path'
import type { DjStudioEdit, DjStudioSide } from '../../shared/mixtapeDjStudio'

type Row = Record<string, unknown>
type Reader = (file: string) => Promise<Row>
const obj = (v: unknown): Row => (v && typeof v === 'object' ? (v as Row) : {})
const rows = (v: unknown) => (Array.isArray(v) ? v.map(obj) : [])
const num = (v: unknown, initial: number) =>
  typeof v === 'number' && Number.isFinite(v) ? v : initial
function id(version: string, key: unknown) {
  if (typeof key !== 'string') return
  const name = key.startsWith(version + '/') ? key.slice(version.length + 1) : key
  if (/^[\w-]+$/.test(name)) return name
}
async function optional(file: string, read: Reader) {
  try {
    return await read(file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

export async function readDjStudioEdit(
  root: string,
  version: string,
  project: Row,
  item: Row,
  tempo: number,
  read: Reader
): Promise<DjStudioEdit | undefined> {
  const track = id(version, item.key)
  if (!track) return
  const mix = await optional(path.join(root, 'mix-data-table', version, track), read)
  if (!mix) return
  const beats = rows(mix.mixMap)
    .filter((b) => b.duration !== 0)
    .map((b) => ({
      time: num(b.time, NaN),
      duration: num(b.duration, NaN),
      index: num(b.trackBeatIx, NaN)
    }))
  if (
    !beats.length ||
    beats.some((b) => !Number.isFinite(b.time) || !(b.duration > 0) || !Number.isFinite(b.index))
  )
    return
  const cues = rows(obj(mix.cueData).systemCuePoints)
  const effects = rows(project.autoEffects).filter(
    (e) => !e.isDisabled && e.mixTrackKey === item.key
  )
  const transition = effects.find((e) => !e.isTrackEffect)
  const omissions = new Set<string>()
  if (transition?.locked) omissions.add('locks')
  if (rows(project.jingleList).length) omissions.add('clips')
  const pitch = mix.pitch ?? 0
  if (!isTrackPitch(pitch)) omissions.add('pitch')
  if (effects.some((e) => e.isTrackEffect)) omissions.add('trackFx')
  if (
    project.mixBpmFixedMode &&
    num(project.mixBpmEnd, 0) > 0 &&
    project.mixBpmEnd !== project.mixBpmStart
  )
    omissions.add('tempo')
  const key = id(version, transition?.key)
  async function automation(owner: string | undefined): Promise<DjStudioSide> {
    const side: DjStudioSide = {}
    if (!owner) return side
    const names = { volume: 'volume', low: 'eq-low', mid: 'eq-mid', high: 'eq-high' } as const
    await Promise.all(
      (Object.keys(names) as (keyof typeof names)[]).map(async (field) => {
        const file = path.join(root, 'automation-data-table', version, owner, names[field])
        const raw = await optional(file, read)
        const points = rows(raw?.points).flatMap((p) => {
          if (num(p.skew, 0) || num(p.slope, 0)) omissions.add('curveShape')
          if (
            typeof p.time !== 'number' ||
            !Number.isFinite(p.time) ||
            typeof p.value !== 'number' ||
            !Number.isFinite(p.value)
          )
            return []
          return [{ time: p.time, value: p.value }]
        })
        if (points.length) side[field] = points.sort((a, b) => a.time - b.time)
      })
    )
    return side
  }
  const [trackAutomation, outgoing, incoming] = await Promise.all([
    automation(track),
    automation(key && key + '_0'),
    automation(key && key + '_1')
  ])
  const presets = rows(transition?.effects).map((e) => ({
    name: String(e.effectName ?? ''),
    params: Object.fromEntries(
      Object.entries(obj(e.effectParams)).filter(
        (kv): kv is [string, number] => typeof kv[1] === 'number' && Number.isFinite(kv[1])
      )
    )
  }))
  if (
    presets.some(
      (e) =>
        ![
          'AE_CrossFade',
          'AE_Bass_Swap',
          'AE_Bass_CrossFade',
          'AE_Swap',
          'AE_ManualVolume'
        ].includes(e.name)
    )
  )
    omissions.add('effects')
  const len = Math.max(0, num(transition?.duration, transition ? 32 : 0))
  const center = num(transition?.bpmLinePos, 0.75),
    width = num(transition?.bpmLineLen, 0.5)
  const bpmAutomation = await optional(
    path.join(root, 'automation-data-table', version, track, 'bpm'),
    read
  )
  if (rows(bpmAutomation?.points).length) omissions.add('tempo')
  const outBeat = num(cues[1]?.beat, -1)
  return {
    beats,
    entry: Math.max(0, num(cues[0]?.beat, 0)),
    exit: outBeat >= 0 ? Math.min(beats.length, outBeat) : beats.length,
    tempo: tempo > 0 ? tempo : 60 / beats[0].duration,
    fixedTempo:
      project.mixBpmFixedMode && num(project.mixBpmStart, 0) > 0
        ? Number(project.mixBpmStart)
        : undefined,
    ...(isTrackPitch(pitch) && pitch !== 0 ? { pitchSemitones: pitch } : {}),
    gain: num(mix.trackOutputGain, 0),
    automation: trackAutomation,
    transition: {
      beats: len,
      rampStart: Math.min(1, Math.max(0, center - width / 2)),
      rampEnd: Math.min(1, Math.max(0, center + width / 2)),
      effects: presets,
      sides: [outgoing, incoming]
    },
    omissions: [...omissions]
  }
}
