import type { MixtapeGainPoint, MixtapeTrack } from './types'
import type { RecordedParam } from './studioAutomationTake'

// Transient curves for the realtime graph. Offline renders receive explicit track overrides.
export const liveRecordedEnvelopes = new WeakMap<
  MixtapeTrack,
  Partial<Record<RecordedParam, MixtapeGainPoint[]>>
>()
