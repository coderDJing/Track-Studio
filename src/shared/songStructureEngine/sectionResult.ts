import type { StructureMood } from './rhythmicStyle'
import type { PercussionBuild } from './drumBuilds'

export type SectionKind = 'intro' | 'up' | 'down' | 'chorus' | 'verse' | 'bridge' | 'outro'

export interface MeasuredSection {
  /** Beat coordinates are one-based. The end belongs to the next section. */
  startBeat: number
  endBeat: number
  kind: SectionKind
  variant: number
  label: string
  theme: number
  drivingPulse: boolean
  rhythmicVariation: boolean
  risingTexture: boolean
  landmarks: number[]
  fill: boolean
  transitionBeat: number
}

export interface MeasuredStructure {
  mood: StructureMood
  endBeat: number
  sections: MeasuredSection[]
}

export function materializeSections(
  mood: StructureMood,
  starts: number[],
  endBeat: number,
  roles: number[],
  fills: number[],
  muted: boolean[],
  builds: (PercussionBuild | undefined)[]
): MeasuredStructure {
  const themes = new Map<number, number>()
  const sections = roles.map((role, i): MeasuredSection => {
    let kind: SectionKind,
      variant = 0,
      theme = 0,
      drivingPulse = false,
      rhythmicVariation = false,
      risingTexture = false
    let landmarks: number[] = []
    const startBeat = starts[i],
      end = starts[i + 1] ?? endBeat
    if (!Number.isInteger(startBeat) || startBeat < 1 || end <= startBeat)
      throw new Error('Invalid measured section bounds')
    if (mood === 'high') {
      const family = Math.trunc(role / (role >= 100 ? 100 : 10))
      const pattern = role % 10
      switch (family) {
        case 1:
          kind = 'intro'
          break
        case 3:
          kind = 'up'
          break
        case 4:
          kind = 'chorus'
          break
        case 5:
          kind = 'down'
          break
        case 6:
          kind = 'outro'
          break
        default:
          throw new Error('Unknown dance section family')
      }
      if (kind === 'up') {
        variant = pattern < 2 ? pattern + 1 : 3
        risingTexture = pattern === 1
        rhythmicVariation = pattern >= 2
        if (rhythmicVariation) {
          const patternBeats = builds[i]?.beats
          if (!patternBeats) throw new Error('Missing percussion landmarks in build section')
          landmarks = pattern === 2 ? patternBeats.slice(1) : patternBeats.slice(0, 1)
        }
      } else if (kind !== 'down') {
        drivingPulse = pattern === 1 && starts.length !== 1
        rhythmicVariation = pattern === 1 && starts.length === 1
        variant = drivingPulse ? 1 : 2
      }
    } else if (role === 10) kind = 'intro'
    else if (role === 40) kind = 'chorus'
    else if (role === 50) kind = 'bridge'
    else if (role === 60) kind = 'outro'
    else if (role > 60) {
      kind = 'verse'
      if (!themes.has(role)) themes.set(role, 1 + (themes.size % 6))
      theme = themes.get(role)!
      variant = mood === 'mid' ? theme : theme <= 3 ? 1 : 2
    } else throw new Error('Unknown melodic section family')
    return {
      startBeat,
      endBeat: end,
      kind,
      variant,
      label: variant ? kind + '_' + variant : kind,
      theme,
      drivingPulse,
      rhythmicVariation,
      risingTexture,
      landmarks,
      fill: role > 100 && !muted[i],
      transitionBeat: fills[i]
    }
  })
  return { mood, endBeat, sections }
}
