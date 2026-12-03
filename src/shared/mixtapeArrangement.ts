export type MixtapeProjectBpmPoint = { sec: number; bpm: number; source?: 'auto' | 'manual' }

export type MixtapeArrangementSnapshot = {
  entries: Array<{ itemId: string; startSec: number }>
  bpmEnvelope: MixtapeProjectBpmPoint[]
  bpmEnvelopeDurationSec: number
  gridPhaseOffsetSec: number
}

export type MixtapeArrangementRequest = MixtapeArrangementSnapshot & {
  playlistId: string
}

export type MixtapeArrangementResult = {
  updated: number
  snapshot: MixtapeArrangementSnapshot
}
