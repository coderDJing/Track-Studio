import { SAMPLE_STEM_GROUPS, type MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import type { TransportEntry } from './timelineTransportAudioData'
import { projectSampleClip } from './timelineSampleClips'

// Dropped audio stays at native speed. Imported edits may carry their own tempo map.
export function externalSampleAudio(
  clip: MixtapeSampleClip,
  stem: boolean,
  playableInBrowser: (path: string) => boolean,
  exportStems = false
) {
  if (!clip.externalSource) return null
  const { filePath, durationSec, warp } = clip.externalSource
  const sourceDuration = warp?.at(-1)?.source ?? durationSec
  const audioRef = {
    filePath,
    decodeMode: playableInBrowser(filePath) ? ('browser' as const) : ('ipc' as const),
    audioBuffer: null
  }
  const source: TransportEntry = {
    trackId: '',
    filePath,
    audioRef,
    startSec: 0,
    duration: durationSec,
    trackDuration: durationSec,
    sourceDuration,
    sourceSegmentDuration: sourceDuration,
    sourceOffsetSec: 0,
    localStartSec: 0,
    baseLocalStartSec: 0,
    firstBeatSec: 0,
    downbeatBeatOffset: 0,
    bpm: 120,
    originalBpm: 120,
    beatSec: 0.5,
    pitchSemitones: clip.externalSource.pitchSemitones,
    masterTempo: !!warp,
    syncAnchorSec: 0,
    tempoRatio: 1,
    tempoSnapshot: {
      signature: 'external:' + durationSec,
      durationSec,
      baseDurationSec: durationSec,
      sourceDurationSec: sourceDuration,
      sampleWarp: warp,
      baseBpm: 120,
      originalBpm: 120,
      gridSourceBpm: 120,
      beatSourceSec: 0.5,
      firstBeatSourceSec: 0,
      downbeatBeatOffset: 0,
      controlPoints: []
    },
    mixEnvelopes: {},
    mixEnvelopeSources: {},
    volumeMuteSegments: []
  }
  if (exportStems && clip.kind !== 'full') {
    source.windowSource = filePath
    source.stemAudioById = {}
    for (const stemId of SAMPLE_STEM_GROUPS[clip.kind])
      source.stemAudioById[stemId] = { ...audioRef, stemId }
  }
  const sample = projectSampleClip(clip, source, stem)
  if (!sample) return null
  return { source, sample }
}
