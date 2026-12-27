import {
  compareOrderPair,
  isSetOrderOctaveGap,
  readOrderTrack,
  type SetAutoOrderSong
} from './setAutoOrder'
import { isHarmonicMixCompatible } from './keyDisplay'

// 整曲分数相差 20 分只标记为建议复听，不改变排歌代价。
export const TRANSITION_ENERGY_STEP = 20
export type TransitionRisk = 'tempo' | 'key' | 'energy'
export type SetTransition = {
  position: number
  from: SetAutoOrderSong
  to: SetAutoOrderSong
  tempo: 'gap' | 'double' | 'half' | 'variable' | 'unknown' | 'close'
  key: 'outside' | 'match' | 'unknown'
  energy: 'up' | 'down' | 'smooth' | 'mixed' | 'unknown'
  delta?: number
  risks: TransitionRisk[]
}

export function diagnoseSetTransitions(
  songs: readonly SetAutoOrderSong[]
): (SetTransition | null)[] {
  const tracks = songs.map(readOrderTrack)
  return tracks.map((right, position) => {
    if (!position) return null
    const left = tracks[position - 1]
    const risks: TransitionRisk[] = []
    let tempo: SetTransition['tempo'] = 'unknown'
    if (left.logBpm !== undefined && right.logBpm !== undefined) {
      const gap = right.logBpm - left.logBpm
      if (left.dynamic || right.dynamic) tempo = 'variable'
      else if (isSetOrderOctaveGap(Math.abs(gap))) tempo = gap > 0 ? 'double' : 'half'
      else if (compareOrderPair(left, right).hintGap > 0) {
        risks.push('tempo')
        tempo = 'gap'
      } else tempo = 'close'
    }
    let key: SetTransition['key'] = 'unknown'
    if (left.key && right.key) {
      key = isHarmonicMixCompatible(left.key, right.key) ? 'match' : 'outside'
      if (key === 'outside') risks.push('key')
    }
    let energy: SetTransition['energy'] = 'unknown'
    let delta: number | undefined
    if (left.version && right.version && left.energy !== undefined && right.energy !== undefined) {
      if (left.version !== right.version) energy = 'mixed'
      else {
        delta = right.energy - left.energy
        if (Math.abs(delta) >= TRANSITION_ENERGY_STEP) {
          energy = delta > 0 ? 'up' : 'down'
          risks.push('energy')
        } else energy = 'smooth'
      }
    }
    return {
      position,
      from: songs[position - 1],
      to: songs[position],
      tempo,
      key,
      energy,
      delta,
      risks
    }
  })
}
