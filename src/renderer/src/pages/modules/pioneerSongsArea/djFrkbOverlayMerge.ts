import type { IPioneerPlaylistTrack, ISongInfo } from 'src/types/globals'

type OverlayCarrier = Pick<
  IPioneerPlaylistTrack,
  | 'key'
  | 'bpm'
  | 'beatGridMap'
  | 'rekordboxGridEntries'
  | 'energyScore'
  | 'energyAlgorithmVersion'
  | 'energyAnalysis'
  | 'energySourceGridSignature'
  | 'songStructure'
  | 'structureAttempt'
  | 'frkbAnalysis'
>

const hasField = (value: OverlayCarrier, field: 'key' | 'grid') =>
  Boolean(value.frkbAnalysis?.fields.includes(field))

/**
 * runtime 读取结果（next）就是主进程叠加 FRKB 层之后的权威值。FRKB 层字段必须整体跟随 next，
 * 不能沿用 `next ?? current`：否则本机结果被清除或写回设备后，旧的 FRKB 值会残留在行上。
 * current 只用于 next 没有覆盖 Key 时保留元数据里的设备 Key。
 */
export const resolveDjFrkbOverlayFields = (current: OverlayCarrier, next: OverlayCarrier) => {
  const key = hasField(next, 'key')
    ? next.key
    : hasField(current, 'key')
      ? 'key' in next
        ? next.key
        : current.frkbAnalysis?.deviceKey
      : current.key
  const marker = next.frkbAnalysis
  const gridFromNext = hasField(next, 'grid') || hasField(current, 'grid')
  return {
    key,
    frkbAnalysis: marker,
    energyScore: marker ? next.energyScore : undefined,
    energyAlgorithmVersion: marker ? next.energyAlgorithmVersion : undefined,
    energyAnalysis: marker ? next.energyAnalysis : undefined,
    energySourceGridSignature: marker ? next.energySourceGridSignature : undefined,
    songStructure: marker ? next.songStructure : undefined,
    structureAttempt: marker ? next.structureAttempt : undefined,
    gridFromNext
  }
}

export const mergeDjFrkbOverlayIntoTrack = <T extends IPioneerPlaylistTrack>(
  merged: T,
  current: OverlayCarrier,
  next: OverlayCarrier
): T => {
  if (!current.frkbAnalysis && !next.frkbAnalysis) return merged
  const { gridFromNext, ...fields } = resolveDjFrkbOverlayFields(current, next)
  return {
    ...merged,
    ...fields,
    ...(gridFromNext
      ? {
          bpm: next.bpm,
          beatGridMap: next.beatGridMap,
          rekordboxGridEntries: next.rekordboxGridEntries
        }
      : {})
  }
}

export const mergeDjFrkbOverlayIntoSong = (
  patched: ISongInfo,
  current: ISongInfo,
  next: OverlayCarrier
): ISongInfo => {
  if (!current.frkbAnalysis && !next.frkbAnalysis) return patched
  const { gridFromNext, ...fields } = resolveDjFrkbOverlayFields(current, next)
  return {
    ...patched,
    ...fields,
    ...(gridFromNext
      ? {
          bpm: next.bpm,
          beatGridMap: next.beatGridMap,
          beatGridSource: next.beatGridMap?.source,
          rekordboxGridEntries: next.rekordboxGridEntries?.map((entry) => ({ ...entry }))
        }
      : {})
  }
}

export const isSameDjFrkbOverlay = (left: OverlayCarrier, right: OverlayCarrier) =>
  JSON.stringify([
    left.key,
    left.frkbAnalysis,
    left.energyScore,
    left.energyAnalysis,
    left.songStructure
  ]) ===
  JSON.stringify([
    right.key,
    right.frkbAnalysis,
    right.energyScore,
    right.energyAnalysis,
    right.songStructure
  ])
