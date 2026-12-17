import { computed, ref, type Ref } from 'vue'
import type { AbletonExportProjectInput } from '@shared/mixtapeAbletonExport'
import type { RekordboxSetExportInput } from '@shared/mixtapeRekordboxSetExport'
import type { TraktorSetExportInput } from '@shared/mixtapeTraktorSetExport'
import type { VirtualDjSetExportInput } from '@shared/mixtapeVirtualDjSetExport'
import type { DjSetExportInput } from '@shared/mixtapeSeratoCrateExport'
import type { CueSheetExportInput } from '@shared/mixtapeCueSheetExport'
import type { TracklistTxtExportInput } from '@shared/mixtapeTracklistTxtExport'
import type { SetReportCsvExportInput } from '@shared/mixtapeSetReportCsv'
import type { DjPerformanceCueMode, TransitionCueDescriptor } from '@shared/mixtapePerformanceCues'
import { STUDIO_INPUT_LANE } from '@shared/mixtapeSampleClips'
import { buildEngineDjSetSongs } from '@shared/mixtapeEngineSetExport'
import { normalizeSongBeatGridMapV2 } from '@shared/songBeatGridMapV2'
import { openExternalLibraryPlaylistForSelectedTracks } from '@renderer/utils/externalLibraryPlaylist'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { hasStudioStemAssets, hasStudioStemAutomation } from './mixtapeStudioStem'
import { MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM, normalizeMixEnvelopePoints } from './gainEnvelope'
import { studioHandoffStyle } from './studioHandoffStyle'
import type { MixtapeEnvelopeParamId, MixtapeTrack } from './types'
import { transitionMusicalClock } from './timelineBeatNavigation'
import { summarizeTrackGainBadge } from './trackGainSummary'
import type { useMixtape } from '@renderer/composables/useMixtape'
import { readMixtapeGlobalTempoSnapshot } from './mixtapeGlobalTempoState'
import { listTransitionRanges, type TransitionDirectoryRow } from './transitionDirectory'

const DJ_CUE_MODE_STORAGE_KEY = 'frkb.mixtape.djCueMode.v1'

const QUICK_STYLE_LABELS: Record<string, string> = {
  equalPower: 'Equal Power',
  bassSwap: 'Bass Swap',
  highToLow: 'High->Low',
  lowToHigh: 'Low->High',
  linear: 'Linear',
  smooth: 'Smooth'
}

function readStoredDjCueMode(): DjPerformanceCueMode {
  try {
    const raw = window.localStorage.getItem(DJ_CUE_MODE_STORAGE_KEY)
    return raw === 'expert' ? 'expert' : 'guided'
  } catch {
    return 'guided'
  }
}

type UseMixtapeDawExportsOptions = {
  mixtape: ReturnType<typeof useMixtape>
  canExport: Ref<boolean>
  busy: Ref<boolean>
  onToast?: (msg: string) => void
}

export function useMixtapeDawExports({
  mixtape,
  canExport,
  busy,
  onToast
}: UseMixtapeDawExportsOptions) {
  const djCueMode = ref<DjPerformanceCueMode>(readStoredDjCueMode())

  const toggleDjCueMode = () => {
    const next: DjPerformanceCueMode = djCueMode.value === 'guided' ? 'expert' : 'guided'
    djCueMode.value = next
    try {
      window.localStorage.setItem(DJ_CUE_MODE_STORAGE_KEY, next)
    } catch {}
    onToast?.(
      mixtape.t(
        next === 'guided'
          ? 'mixtape.studio.djCueModeSwitchedGuided'
          : 'mixtape.studio.djCueModeSwitchedExpert'
      )
    )
  }

  function describeTransitionAction(row: TransitionDirectoryRow): TransitionCueDescriptor {
    const clock = transitionMusicalClock(row.items[0], mixtape.resolveTrackSourceDurationSeconds)
    const rawBars = Math.max(0, (clock.beatAt(row.end) - clock.beatAt(row.start)) / 4)
    const bars =
      rawBars > 0 ? (rawBars >= 4 ? Math.round(rawBars) : Number(rawBars.toFixed(1))) : undefined
    const [outItem, inItem] = row.items
    const fxRecord = outItem.track.studioTransitionFx?.[inItem.track.id]
    const activeFxNames = fxRecord
      ? Object.entries(fxRecord)
          .filter(([, cfg]) => Boolean(cfg && typeof cfg === 'object'))
          .map(([name]) => name.charAt(0).toUpperCase() + name.slice(1))
      : []

    let styleTag: string
    if (
      mixtape.mixtapeMixMode.value === 'stem' &&
      (hasStudioStemAutomation(outItem.track) || hasStudioStemAutomation(inItem.track))
    ) {
      styleTag = 'Stem Mix'
    } else if (activeFxNames.length > 0) {
      styleTag = activeFxNames.slice(0, 2).join('+')
    } else {
      const handoff = studioHandoffStyle(row, mixtape.resolveTrackSourceDurationSeconds)
      const identified = handoff && !handoff.untouched() ? handoff.identify() : null
      if (identified?.style) {
        styleTag = QUICK_STYLE_LABELS[identified.style] ?? identified.style
      } else if (handoff?.volumeSwap) {
        styleTag = 'Cut Swap'
      } else {
        styleTag = 'Blend'
      }
    }
    const keyMode = outItem.track.studioKeyChanges?.[inItem.track.id]?.mode
    if (keyMode === 'swap') {
      styleTag = styleTag ? `${styleTag}+Key` : 'Key Swap'
    }
    return { bars, styleTag }
  }

  function buildDjSetTracks() {
    const layout = mixtape.laneTracks.value
      .flat()
      .slice()
      .sort((a, b) => a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder)
    const transitions = listTransitionRanges(layout, mixtape.resolveTrackDurationSeconds)
    const mixInByTrack = new Map<string, { sec: number; action: TransitionCueDescriptor }>()
    const mixOutByTrack = new Map<
      string,
      { start: number; end: number; action: TransitionCueDescriptor }
    >()
    for (const row of transitions) {
      if (row.items.length !== 2) continue
      const [outItem, inItem] = row.items
      const outOffset = outItem.track.studioSourceWindow?.startSec ?? 0
      const inOffset = inItem.track.studioSourceWindow?.startSec ?? 0
      const action = describeTransitionAction(row)
      mixOutByTrack.set(outItem.track.id, {
        start: Math.max(0, outOffset + (row.start - outItem.startSec)),
        end: Math.max(0, outOffset + (row.end - outItem.startSec)),
        action
      })
      mixInByTrack.set(inItem.track.id, {
        sec: Math.max(0, inOffset + (row.start - inItem.startSec)),
        action
      })
    }
    return layout.map((item) => {
      const outCue = mixOutByTrack.get(item.track.id)
      const inCue = mixInByTrack.get(item.track.id)
      return {
        id: item.track.id,
        title: mixtape.resolveTrackTitle(item.track),
        artist: item.track.artist,
        genre: item.track.genre,
        filePath: item.track.filePath,
        durationSec: mixtape.resolveTrackSourceDurationSeconds(item.track),
        bpm: Number(item.track.originalBpm ?? item.track.bpm) || 120,
        firstBeatMs:
          Number.isFinite(item.track.firstBeatMs) && Number(item.track.firstBeatMs) >= 0
            ? Number(item.track.firstBeatMs)
            : undefined,
        downbeatBeatOffset: item.track.downbeatBeatOffset,
        beatGridMap:
          normalizeSongBeatGridMapV2(item.track.beatGridMap, { allowSingleClip: true }) ??
          undefined,
        firstBeatSec:
          Number.isFinite(item.track.firstBeatMs) && Number(item.track.firstBeatMs) > 0
            ? Number(item.track.firstBeatMs) / 1000
            : 0,
        key: mixtape.formatArrangementKey(item.track) || item.track.key || '',
        hotCues: item.track.hotCues,
        memoryCues: item.track.memoryCues,
        mixInSec: inCue?.sec,
        mixOutSec: outCue?.start,
        mixOutEndSec: outCue?.end,
        mixInAction: inCue?.action,
        mixOutAction: outCue?.action
      }
    })
  }

  const exportAbletonProject = async () => {
    if (!canExport.value || busy.value) return
    const layout = mixtape.laneTracks.value.flat()
    const transitions = listTransitionRanges(layout, mixtape.resolveTrackDurationSeconds)
    const fadeInByTrack = new Map<string, number>()
    const fadeOutByTrack = new Map<string, number>()
    for (const row of transitions) {
      if (row.items.length !== 2) continue
      const span = Math.max(0, row.end - row.start)
      fadeOutByTrack.set(row.items[0].track.id, span)
      fadeInByTrack.set(row.items[1].track.id, span)
    }
    const tempo = readMixtapeGlobalTempoSnapshot()
    const masterBpm =
      tempo.bpmEnvelope[0]?.bpm ??
      Number(layout[0]?.track.originalBpm ?? layout[0]?.track.bpm ?? 124)
    const isStemMode = mixtape.mixtapeMixMode.value === 'stem'

    const readEnv = (track: MixtapeTrack, durationSec: number, param: MixtapeEnvelopeParamId) =>
      normalizeMixEnvelopePoints(
        param,
        track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]],
        durationSec
      ).map((p) => ({ sec: p.sec, gain: p.gain }))

    const payload: AbletonExportProjectInput = {
      projectName: mixtape.displayName.value || 'Mixtape',
      masterBpm: Number.isFinite(masterBpm) && masterBpm > 0 ? masterBpm : 124,
      tempoEnvelope: tempo.bpmEnvelope.map((pt) => ({ sec: pt.sec, bpm: pt.bpm })),
      tracks: layout.map((item) => {
        const durationSec = mixtape.resolveTrackDurationSeconds(item.track)
        const stemsReady = isStemMode && hasStudioStemAssets(item.track)

        return {
          id: item.track.id,
          title: mixtape.resolveTrackTitle(item.track),
          filePath: item.track.filePath,
          laneIndex: item.laneIndex,
          startSec: item.startSec,
          durationSec,
          sourceStartSec: item.track.studioSourceWindow?.startSec ?? 0,
          sourceDurationSec: mixtape.resolveTrackSourceDurationSeconds(item.track),
          bpm: Number(item.track.originalBpm ?? item.track.bpm) || 124,
          pitchSemitones: item.track.pitchSemitones ?? 0,
          fadeInSec: fadeInByTrack.get(item.track.id) ?? 0,
          fadeOutSec: fadeOutByTrack.get(item.track.id) ?? 0,
          volumeEnvelope: readEnv(item.track, durationSec, 'volume'),
          eqEnvelopes: {
            low: readEnv(item.track, durationSec, 'low'),
            mid: readEnv(item.track, durationSec, 'mid'),
            high: readEnv(item.track, durationSec, 'high')
          },
          ...(stemsReady
            ? {
                stems: {
                  vocal: {
                    filePath: item.track.stemVocalPath!,
                    volumeEnvelope: readEnv(item.track, durationSec, 'vocal')
                  },
                  drums: {
                    filePath: item.track.stemDrumsPath!,
                    volumeEnvelope: readEnv(item.track, durationSec, 'drums')
                  },
                  bass: {
                    filePath: item.track.stemBassPath!,
                    volumeEnvelope: readEnv(item.track, durationSec, 'bass')
                  },
                  inst: {
                    filePath: item.track.stemInstPath!,
                    volumeEnvelope: readEnv(item.track, durationSec, 'inst')
                  }
                }
              }
            : {})
        }
      }),
      sampleClips: mixtape.sampleClips.clips.value.flatMap((clip) => {
        const sourceTrack = mixtape.tracks.value.find((t) => t.id === clip.trackId)
        const filePath = clip.externalSource?.filePath ?? sourceTrack?.filePath ?? ''
        const durationSec = Math.max(0, clip.sourceEndSec - clip.sourceStartSec)
        if (!filePath || !(durationSec > 0)) return []
        const volumeEnvelope = clip.volumePoints?.map((pt) => ({
          sec: pt.sec,
          gain: Math.pow(10, pt.db / 20)
        }))
        return [
          {
            id: clip.id,
            title: clip.externalSource?.label ?? sourceTrack?.title ?? 'Sample',
            filePath,
            laneIndex: clip.laneIndex ?? 0,
            isVoiceoverLane: clip.laneIndex === STUDIO_INPUT_LANE,
            startSec: clip.startSec,
            durationSec,
            sourceStartSec: clip.sourceStartSec,
            gainDb: clip.gainDb,
            fadeInSec: clip.fadeInSec ?? 0,
            fadeOutSec: clip.fadeOutSec ?? 0,
            volumeEnvelope
          }
        ]
      })
    }
    await window.electron.ipcRenderer.invoke('mixtape:export-ableton-als', payload)
  }

  const exportRekordboxSetXml = async () => {
    if (!canExport.value || busy.value) return
    const payload: RekordboxSetExportInput = {
      playlistName: mixtape.displayName.value || 'Mixtape',
      cueMode: djCueMode.value,
      tracks: buildDjSetTracks()
    }
    await window.electron.ipcRenderer.invoke('mixtape:export-rekordbox-set-xml', payload)
  }

  const exportEngineDjSet = async () => {
    if (!canExport.value || busy.value) return
    const songs = buildEngineDjSetSongs(buildDjSetTracks(), { cueMode: djCueMode.value })
    if (!songs.length) return
    const runtime = useRuntimeStore()
    try {
      const latestSetting = await window.electron.ipcRenderer.invoke('getSetting')
      if (latestSetting && typeof latestSetting === 'object') {
        runtime.setting = latestSetting
      }
    } catch {}
    await openExternalLibraryPlaylistForSelectedTracks({
      kind: 'engineDj',
      playlistName: mixtape.displayName.value || 'Mixtape',
      tracks: songs,
      syncMixCues: true
    })
  }

  const exportTraktorSetNml = async () => {
    if (!canExport.value || busy.value) return
    const payload: TraktorSetExportInput = {
      playlistName: mixtape.displayName.value || 'Mixtape',
      cueMode: djCueMode.value,
      tracks: buildDjSetTracks()
    }
    await window.electron.ipcRenderer.invoke('mixtape:export-traktor-set-nml', payload)
  }

  const exportVirtualDjSetXml = async () => {
    if (!canExport.value || busy.value) return
    const payload: VirtualDjSetExportInput = {
      playlistName: mixtape.displayName.value || 'Mixtape',
      cueMode: djCueMode.value,
      tracks: buildDjSetTracks()
    }
    await window.electron.ipcRenderer.invoke('mixtape:export-virtualdj-set-xml', payload)
  }

  const exportSeratoCrate = async () => {
    if (!canExport.value || busy.value) return
    const payload: DjSetExportInput = {
      playlistName: mixtape.displayName.value || 'Mixtape',
      tracks: buildDjSetTracks()
    }
    await window.electron.ipcRenderer.invoke('mixtape:export-serato-crate', payload)
  }

  const exportM3u8Playlist = async () => {
    if (!canExport.value || busy.value) return
    const payload: DjSetExportInput = {
      playlistName: mixtape.displayName.value || 'Mixtape',
      tracks: buildDjSetTracks()
    }
    await window.electron.ipcRenderer.invoke('mixtape:export-m3u8-playlist', payload)
  }

  const exportCueSheet = async () => {
    if (!canExport.value || busy.value) return
    const layout = mixtape.laneTracks.value
      .flat()
      .slice()
      .sort((a, b) => a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder)
    const title = mixtape.displayName.value || 'Mixtape'
    const payload: CueSheetExportInput = {
      title,
      audioFileName: `${title}.wav`,
      tracks: layout.map((item) => ({
        title: mixtape.resolveTrackTitle(item.track),
        artist: item.track.artist,
        startSec: item.startSec
      }))
    }
    await window.electron.ipcRenderer.invoke('mixtape:export-cue-sheet', payload)
  }

  const exportTracklistTxt = async () => {
    if (!canExport.value || busy.value) return
    const layout = mixtape.laneTracks.value
      .flat()
      .slice()
      .sort((a, b) => a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder)
    const payload: TracklistTxtExportInput = {
      title: mixtape.displayName.value || 'Mixtape',
      totalDurationSec: mixtape.timelineDurationSec.value,
      tracks: layout.map((item) => ({
        title: mixtape.resolveTrackTitle(item.track),
        artist: item.track.artist,
        startSec: item.startSec,
        bpm: Number(item.track.originalBpm ?? item.track.bpm) || undefined,
        key: mixtape.formatArrangementKey(item.track) || item.track.key || undefined
      }))
    }
    await window.electron.ipcRenderer.invoke('mixtape:export-tracklist-txt', payload)
  }

  const exportSetReportCsv = async () => {
    if (!canExport.value || busy.value) return
    const layout = mixtape.laneTracks.value
      .flat()
      .slice()
      .sort((a, b) => a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder)
    const transitions = listTransitionRanges(layout, mixtape.resolveTrackDurationSeconds)
    const overlapByIncoming = new Map<string, number>()
    for (const row of transitions) {
      if (row.items.length === 2 && row.end > row.start) {
        overlapByIncoming.set(row.items[1].track.id, row.end - row.start)
      }
    }
    const payload: SetReportCsvExportInput = {
      title: mixtape.displayName.value || 'Mixtape',
      tracks: layout.map((item, idx) => ({
        order: idx + 1,
        startSec: item.startSec,
        title: mixtape.resolveTrackTitle(item.track),
        artist: item.track.artist,
        durationSec: mixtape.resolveTrackDurationSeconds(item.track),
        bpm: Number(item.track.originalBpm ?? item.track.bpm) || undefined,
        key: mixtape.formatArrangementKey(item.track) || item.track.key || '',
        gainDb: summarizeTrackGainBadge(item.track)?.db ?? 0,
        overlapSec: overlapByIncoming.get(item.track.id),
        filePath: item.track.filePath
      }))
    }
    await window.electron.ipcRenderer.invoke('mixtape:export-set-csv', payload)
  }

  const exportPortableProject = async () => {
    if (!canExport.value || busy.value) return
    const playlistId = mixtape.mixtapePlaylistId.value
    if (!playlistId) return
    const res = (await window.electron.ipcRenderer.invoke('mixtape:export-portable-project', {
      playlistId,
      projectName: mixtape.displayName.value || 'Mixtape'
    })) as { ok?: boolean; canceled?: boolean; trackCount?: number } | undefined
    if (res?.ok) {
      onToast?.(mixtape.t('mixtape.studio.portableExportDone', { count: res.trackCount ?? 0 }))
    } else if (res && !res.canceled) {
      onToast?.(mixtape.t('mixtape.studio.portableArchiveFailed'))
    }
  }

  const importPortableProject = async () => {
    if (busy.value) return
    const res = (await window.electron.ipcRenderer.invoke('mixtape:import-portable-project', {
      referencePlaylistId: mixtape.mixtapePlaylistId.value
    })) as
      { ok?: boolean; canceled?: boolean; playlistName?: string; trackCount?: number } | undefined
    if (res?.ok) {
      onToast?.(
        mixtape.t('mixtape.studio.portableImportDone', {
          name: res.playlistName ?? 'Mixtape',
          count: res.trackCount ?? 0
        })
      )
    } else if (res && !res.canceled) {
      onToast?.(mixtape.t('mixtape.studio.portableArchiveFailed'))
    }
  }

  const importExternalPlaylist = async () => {
    if (busy.value) return
    const res = (await window.electron.ipcRenderer.invoke('mixtape:import-external-playlist', {
      referencePlaylistId: mixtape.mixtapePlaylistId.value
    })) as
      | {
          ok?: boolean
          canceled?: boolean
          error?: string
          playlistName?: string
          trackCount?: number
          skippedCount?: number
        }
      | undefined
    if (res?.ok) {
      const skipped = res.skippedCount ?? 0
      onToast?.(
        mixtape.t(
          skipped > 0
            ? 'mixtape.studio.externalPlaylistImportDoneWithSkipped'
            : 'mixtape.studio.externalPlaylistImportDone',
          {
            name: res.playlistName ?? 'Mixtape',
            count: res.trackCount ?? 0,
            skipped
          }
        )
      )
    } else if (res && !res.canceled) {
      onToast?.(
        mixtape.t(
          res.error === 'MIXTAPE_EXTERNAL_PLAYLIST_NO_VALID_TRACKS'
            ? 'mixtape.studio.externalPlaylistEmpty'
            : 'mixtape.studio.externalPlaylistFailed'
        )
      )
    }
  }

  const projectExportSubMenu = computed(() => {
    const exportDisabled = !canExport.value || busy.value
    return [
      [
        { name: 'mixtape.studio.exportAbleton', disabled: exportDisabled },
        { name: 'mixtape.studio.exportRekordboxSet', disabled: exportDisabled },
        { name: 'mixtape.studio.exportEngineSet', disabled: exportDisabled },
        { name: 'mixtape.studio.exportTraktorSet', disabled: exportDisabled },
        { name: 'mixtape.studio.exportVirtualDjSet', disabled: exportDisabled },
        { name: 'mixtape.studio.exportSeratoCrate', disabled: exportDisabled },
        { name: 'mixtape.studio.exportM3u8Playlist', disabled: exportDisabled },
        { name: 'mixtape.studio.exportCueSheet', disabled: exportDisabled },
        { name: 'mixtape.studio.exportTracklistTxt', disabled: exportDisabled },
        { name: 'mixtape.studio.exportSetCsv', disabled: exportDisabled }
      ],
      [
        {
          name:
            djCueMode.value === 'guided'
              ? 'mixtape.studio.djCueModeGuidedActive'
              : 'mixtape.studio.djCueModeExpertActive',
          disabled: busy.value
        }
      ],
      [
        { name: 'mixtape.studio.exportPortableProject', disabled: exportDisabled },
        { name: 'mixtape.studio.importPortableProject', disabled: busy.value },
        { name: 'mixtape.studio.importExternalPlaylist', disabled: busy.value }
      ]
    ]
  })

  const handleProjectExportMenuAction = (key: string): boolean => {
    if (key === 'mixtape.studio.exportAbleton') {
      void exportAbletonProject()
      return true
    }
    if (key === 'mixtape.studio.exportRekordboxSet') {
      void exportRekordboxSetXml()
      return true
    }
    if (key === 'mixtape.studio.exportEngineSet') {
      void exportEngineDjSet()
      return true
    }
    if (key === 'mixtape.studio.exportTraktorSet') {
      void exportTraktorSetNml()
      return true
    }
    if (key === 'mixtape.studio.exportVirtualDjSet') {
      void exportVirtualDjSetXml()
      return true
    }
    if (key === 'mixtape.studio.exportSeratoCrate') {
      void exportSeratoCrate()
      return true
    }
    if (key === 'mixtape.studio.exportM3u8Playlist') {
      void exportM3u8Playlist()
      return true
    }
    if (key === 'mixtape.studio.exportCueSheet') {
      void exportCueSheet()
      return true
    }
    if (key === 'mixtape.studio.exportTracklistTxt') {
      void exportTracklistTxt()
      return true
    }
    if (key === 'mixtape.studio.exportSetCsv') {
      void exportSetReportCsv()
      return true
    }
    if (
      key === 'mixtape.studio.djCueModeGuidedActive' ||
      key === 'mixtape.studio.djCueModeExpertActive'
    ) {
      toggleDjCueMode()
      return true
    }
    if (key === 'mixtape.studio.exportPortableProject') {
      void exportPortableProject()
      return true
    }
    if (key === 'mixtape.studio.importPortableProject') {
      void importPortableProject()
      return true
    }
    if (key === 'mixtape.studio.importExternalPlaylist') {
      void importExternalPlaylist()
      return true
    }
    return false
  }

  return {
    djCueMode,
    toggleDjCueMode,
    projectExportSubMenu,
    handleProjectExportMenuAction,
    exportAbletonProject,
    exportRekordboxSetXml,
    exportEngineDjSet,
    exportTraktorSetNml,
    exportVirtualDjSetXml,
    exportSeratoCrate,
    exportM3u8Playlist,
    exportCueSheet,
    exportTracklistTxt,
    exportSetReportCsv,
    exportPortableProject,
    importPortableProject,
    importExternalPlaylist
  }
}
