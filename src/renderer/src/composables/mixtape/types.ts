import type { RhythmRange } from '@shared/mixtapeRhythmFx'
import type { FilterOut } from '@shared/mixtapeFilterOut'
import type { EchoOut } from '@shared/mixtapeEchoOut'
import type { UnifiedDisplayWaveformDetailData } from '@shared/unifiedDisplayWaveform'
import { FIXED_MIXTAPE_STEM_MODE } from '@shared/mixtapeStemMode'
import type { MixtapeStemProfile as SharedMixtapeStemProfile } from '@shared/mixtapeStemProfiles'
import type { SongBeatGridMapV2 } from '@shared/songBeatGridMapV2'
import type { StudioSourceGrid } from '@shared/mixtapeStudioSourceGrid'
import type { StudioTempoPreset, FreeTempoPair } from '@shared/mixtapeArrangement'
import type {
  StudioTrackBlock,
  StudioTransitionFx,
  StudioTrackFxRanges
} from '@shared/mixtapeStudioTransitionFx'
import type { ISongHotCue, ISongMemoryCue } from 'src/types/globals'

export type StemWaveformBand = {
  left: Uint8Array
  right: Uint8Array
  peakLeft: Uint8Array
  peakRight: Uint8Array
}

export type StemWaveformData = {
  duration: number
  sampleRate: number
  step: number
  all: StemWaveformBand
}

export type MixtapeOpenPayload = {
  playlistId?: string
  playlistPath?: string
  playlistName?: string
  focusItemId?: string
}

export type MixtapeRawItem = {
  studioSongStructure?: import('@shared/songStructure').SongStructureAnalysis
  id?: string
  filePath?: string
  fileMissing?: boolean
  mixOrder?: number
  originPlaylistUuid?: string | null
  originPathSnapshot?: string | null
  infoJson?: string | null
  canonicalGrid?: {
    beatGridMap?: SongBeatGridMapV2 | null
    timeBasisOffsetMs?: number
  }
  studioGridPinned?: boolean
  originalSourceGrid?: StudioSourceGrid
  availableGrid?: StudioSourceGrid
  availableStructure?: import('@shared/songStructure').SongStructureAnalysis
}

export type MixtapeMixMode = 'eq' | 'stem'
export type MixtapeStemMode = typeof FIXED_MIXTAPE_STEM_MODE
export type MixtapeStemProfile = SharedMixtapeStemProfile
export type MixtapeStemStatus = 'idle' | 'pending' | 'running' | 'ready' | 'failed'
export type MixtapeWaveformStemId = 'vocal' | 'inst' | 'bass' | 'drums'

export type MixtapeEnvelopeParamId =
  'gain' | 'high' | 'mid' | 'low' | 'vocal' | 'inst' | 'bass' | 'drums' | 'volume'

export type MixtapeTrack = {
  studioSplitPoints?: import('@shared/mixtapeTrackSplits').TrackSplit[]
  studioCuts?: import('@shared/mixtapeTrackCuts').TrackCut[]
  studioSourceWindow?: import('@shared/mixtapeStudioSourceWindow').StudioSourceWindow
  studioSongStructure?: import('@shared/songStructure').SongStructureAnalysis
  // 区分初始渐交曲线与用户后来编辑的曲线。
  studioInitialEnvelopeKeys?: import('@shared/mixtapeStudioInitialAutomation').StudioInitialEnvelopeKeys
  studioVst?: import('@shared/mixtapeVst').VstSlot[]
  studioPhrases?: import('@shared/mixtapeStudioPhrases').StudioPhrase[]
  studioTrackBlocks?: StudioTrackBlock[]
  studioInitialFxKey?: string
  studioKeyChanges?: import('@shared/mixtapeKeyChange').KeyChanges
  studioTransitionFx?: StudioTransitionFx
  studioTransitionFxRanges?: StudioTrackFxRanges
  energyScore?: number
  energyAlgorithmVersion?: number
  genre?: string
  mashupSourcePath?: string
  mixOutSec?: number
  positionLockIds?: string[]
  id: string
  mixOrder: number
  title: string
  artist: string
  duration: string
  durationSec?: number
  filePath: string
  fileMissing?: boolean
  originPath: string
  originPlaylistUuid?: string | null
  hotCues?: ISongHotCue[]
  memoryCues?: ISongMemoryCue[]
  // 调性（如 8A / C#m）
  key?: string
  // 首次加载时的原始调性
  originalKey?: string
  // 当前目标 BPM（可能由吸附对齐自动改写）
  bpm?: number
  // 节拍对齐基准 BPM（原始值或用户手动校正值，不受临时吸附改写影响）
  gridBaseBpm?: number
  // 首次加载时的原始 BPM，用于计算变速比率
  originalBpm?: number
  // 是否启用 Master Tempo（保持调性）
  pitchSemitones?: number
  pitchProfile?: import('@shared/mixtapeTrackPitch').PitchProfile
  masterTempo?: boolean
  // 全局时间线起点（秒）
  startSec?: number
  // 时间线轨道索引（0 起）
  laneIndex?: number
  // 兼容旧数据：单段 Loop（轨道内时间）
  loopSegment?: MixtapeTrackLoopSegment
  // 多段 Loop（轨道内时间）
  loopSegments?: MixtapeTrackLoopSegment[]
  // 增益包络线（轨道内时间 -> 线性增益）
  gainEnvelope?: MixtapeGainPoint[]
  // 兼容旧 EQ 三频包络线（迁移期保留）
  highEnvelope?: MixtapeGainPoint[]
  midEnvelope?: MixtapeGainPoint[]
  lowEnvelope?: MixtapeGainPoint[]
  // Vocal Stem 包络线（轨道内时间 -> 线性增益）
  vocalEnvelope?: MixtapeGainPoint[]
  // Inst Stem 包络线（轨道内时间 -> 线性增益）
  instEnvelope?: MixtapeGainPoint[]
  // Bass Stem 包络线（轨道内时间 -> 线性增益）
  bassEnvelope?: MixtapeGainPoint[]
  // Drums Stem 包络线（轨道内时间 -> 线性增益）
  drumsEnvelope?: MixtapeGainPoint[]
  // 音量包络线（轨道内时间 -> 线性增益，最大 1.0）
  pumpRanges?: RhythmRange[]
  riserRanges?: RhythmRange[]
  filterOuts?: FilterOut[]
  echoOuts?: EchoOut[]
  volumeEnvelope?: MixtapeGainPoint[]
  // 片段静音区间（轨道内时间，静音遮罩）
  vocalMuteRanges?: MixtapeMuteSegment[]
  drumsMuteRanges?: MixtapeMuteSegment[]
  bassMuteRanges?: MixtapeMuteSegment[]
  instMuteRanges?: MixtapeMuteSegment[]
  instrumentalRanges?: MixtapeMuteSegment[]
  vocalOnlyRanges?: MixtapeMuteSegment[]
  volumeMuteSegments?: MixtapeMuteSegment[]
  // 首拍偏移（毫秒）
  firstBeatMs?: number
  // 四拍 downbeat 相位（以拍为单位，仅改变网格线定义，不改变网格线位置）
  downbeatBeatOffset?: number
  // 仅用于把 FRKB 播放/波形时间基准对齐到外部分析源（如 Rekordbox）
  timeBasisOffsetMs?: number
  // 只读歌曲网格快照；项目数据库不再持久化网格副本
  beatGridMap?: SongBeatGridMapV2
  // Stem 素材状态（idle/pending/running/ready/failed）
  stemStatus?: MixtapeStemStatus
  stemError?: string
  stemReadyAt?: number
  stemModel?: string
  stemVersion?: string
  stemVocalPath?: string
  stemInstPath?: string
  stemBassPath?: string
  stemDrumsPath?: string
}

export type MixtapeGainPoint = import('@shared/mixtapeEnvelopeBend').MixtapeEnvelopePoint

export type MixtapeTrackLoopSegment = {
  startSec: number
  endSec: number
  repeatCount: number
}

export type MixtapeBpmPoint = {
  sec: number
  bpm: number
  sourceSec?: number
  allowOffGrid?: boolean
  source?: 'auto' | 'manual'
}

export type MixtapeProjectBpmEnvelopeSnapshot = {
  bpmEnvelope: MixtapeBpmPoint[]
  bpmEnvelopeDurationSec: number
  gridPhaseOffsetSec?: number
  studioTempo?: StudioTempoPreset | null
  freeTempoPairs?: FreeTempoPair[]
}

export type SerializedTrackTempoSnapshot = {
  freeTempoRanges?: { start: number; end: number }[]
  localCuts?: import('@shared/mixtapeTrackCuts').TrackCut[]
  studioSourceWindow?: import('@shared/mixtapeStudioSourceWindow').StudioSourceWindow
  mixOutSec?: number
  sampleWarp?: import('@shared/mixtapeSampleWarp').SampleWarpPoint[]
  signature: string
  durationSec: number
  baseDurationSec: number
  sourceDurationSec: number
  baseBpm: number
  gridSourceBpm: number
  originalBpm: number
  firstBeatSourceSec: number
  beatSourceSec: number
  downbeatBeatOffset: number
  sourceBeatGridMap?: SongBeatGridMapV2
  mappingMode?: 'tempoEnvelope' | 'masterGrid'
  trackStartSec?: number
  masterGridFallbackBpm?: number
  masterGridPhaseOffsetSec?: number
  masterGridPoints?: MixtapeBpmPoint[]
  loopSegments?: MixtapeTrackLoopSegment[]
  loopSegment?: MixtapeTrackLoopSegment
  controlPoints: MixtapeBpmPoint[]
}

export type SerializedVisibleGridLine = {
  sec: number
  sourceSec: number
  level: 'downbeat' | 'beat'
  barNumber?: number
}

export type MixtapeMuteSegment = {
  startSec: number
  endSec: number
}

export type MinMaxSample = {
  min: number
  max: number
}

export type RawWaveformData = {
  duration: number
  sampleRate: number
  rate: number
  frames: number
  startSec?: number
  loadedFrames?: number
  minLeft: Float32Array
  maxLeft: Float32Array
  minRight: Float32Array
  maxRight: Float32Array
  meanLeft?: Float32Array
  meanRight?: Float32Array
  rmsLeft?: Float32Array
  rmsRight?: Float32Array
  compactColorIndex?: Uint8Array
  compactColorLow?: Uint8Array
  compactColorMid?: Uint8Array
  compactColorHigh?: Uint8Array
  compactColorRed?: Uint8Array
  compactColorGreen?: Uint8Array
  compactColorBlue?: Uint8Array
  compactColorRateDivisor?: number
  compactColorStartFrame?: number
  nativeWaveformKind?: 'rekordbox-rgb' | 'rekordbox-triband' | 'rekordbox-blue' | 'engine-dj'
}

export type RawWaveformLevel = RawWaveformData & {
  factor: number
}

export type WaveformTile = {
  index: number
  start: number
  width: number
}

export type WaveformRenderContext = {
  track: MixtapeTrack
  waveformFilePath: string
  waveformStemId: MixtapeWaveformStemId
  trackWidth: number
  sourceDurationSeconds: number
  durationSeconds: number
  tempoSnapshot: SerializedTrackTempoSnapshot
  data: StemWaveformData | UnifiedDisplayWaveformDetailData | null
  frameCount: number
  rawData: RawWaveformData | null
  renderZoom: number
  renderPxPerSec: number
  laneHeight: number
}

export type WaveformPreRenderTask = {
  ctx: WaveformRenderContext
  tile: WaveformTile
  cacheKey: string
}

export type TimelineTrackLayout = {
  track: MixtapeTrack
  laneIndex: number
  startSec: number
  startX: number
  width: number
}

export type TimelineRenderTrack = {
  id: string
  filePath: string
  waveformFilePath?: string
  waveformStemId: MixtapeWaveformStemId
  durationSeconds: number
  timelineDurationSeconds: number
  trackWidth: number
  startSec: number
  startX: number
  laneIndex: number
  skipGrid?: boolean
  laneOffsetY?: number
  laneHeight?: number
  tempoSnapshot: SerializedTrackTempoSnapshot
  visibleGridLines: SerializedVisibleGridLine[]
  visibleGridSignature: string
}

export type TimelineRenderPayload = {
  width: number
  height: number
  pixelRatio: number
  showGridLines: boolean
  allowTileBuild: boolean
  startX: number
  startY: number
  bufferId: string
  zoom: number
  laneHeight: number
  laneGap: number
  trackContentTop: number
  lanePaddingTop: number
  renderPxPerSec: number
  renderVersion: number
  tracks: TimelineRenderTrack[]
}

export type TimelineLayoutSnapshot = {
  layout: TimelineTrackLayout[]
  totalWidth: number
  startOffsets: number[]
  endOffsets: number[]
}
