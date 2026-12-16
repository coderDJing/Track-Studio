import type { Ref } from 'vue'
import type { AbletonExportProjectInput } from '@shared/mixtapeAbletonExport'
import type { RekordboxSetExportInput } from '@shared/mixtapeRekordboxSetExport'
import type { TraktorSetExportInput } from '@shared/mixtapeTraktorSetExport'
import type { DjSetExportInput } from '@shared/mixtapeSeratoCrateExport'
import type { CueSheetExportInput } from '@shared/mixtapeCueSheetExport'
import type { TracklistTxtExportInput } from '@shared/mixtapeTracklistTxtExport'
import type { SetReportCsvExportInput } from '@shared/mixtapeSetReportCsv'
import { buildEngineDjSetSongs } from '@shared/mixtapeEngineSetExport'
import { normalizeSongBeatGridMapV2 } from '@shared/songBeatGridMapV2'
import { openExternalLibraryPlaylistForSelectedTracks } from '@renderer/utils/externalLibraryPlaylist'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { summarizeTrackGainBadge } from './trackGainSummary'
import type { useMixtape } from '@renderer/composables/useMixtape'
import { readMixtapeGlobalTempoSnapshot } from './mixtapeGlobalTempoState'
import { listTransitionRanges } from './transitionDirectory'

type UseMixtapeDawExportsOptions = {
  mixtape: ReturnType<typeof useMixtape>
  canExport: Ref<boolean>
  busy: Ref<boolean>
}

export function useMixtapeDawExports({ mixtape, canExport, busy }: UseMixtapeDawExportsOptions) {
  function buildDjSetTracks() {
    const layout = mixtape.laneTracks.value
      .flat()
      .slice()
      .sort((a, b) => a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder)
    const transitions = listTransitionRanges(layout, mixtape.resolveTrackDurationSeconds)
    const mixInByTrack = new Map<string, number>()
    const mixOutByTrack = new Map<string, { start: number; end: number }>()
    for (const row of transitions) {
      if (row.items.length !== 2) continue
      const [outItem, inItem] = row.items
      const outOffset = outItem.track.studioSourceWindow?.startSec ?? 0
      const inOffset = inItem.track.studioSourceWindow?.startSec ?? 0
      mixOutByTrack.set(outItem.track.id, {
        start: Math.max(0, outOffset + (row.start - outItem.startSec)),
        end: Math.max(0, outOffset + (row.end - outItem.startSec))
      })
      mixInByTrack.set(inItem.track.id, Math.max(0, inOffset + (row.start - inItem.startSec)))
    }
    return layout.map((item) => {
      const outCue = mixOutByTrack.get(item.track.id)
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
        mixInSec: mixInByTrack.get(item.track.id),
        mixOutSec: outCue?.start,
        mixOutEndSec: outCue?.end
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
    const payload: AbletonExportProjectInput = {
      projectName: mixtape.displayName.value || 'Mixtape',
      masterBpm: Number.isFinite(masterBpm) && masterBpm > 0 ? masterBpm : 124,
      tracks: layout.map((item) => ({
        id: item.track.id,
        title: mixtape.resolveTrackTitle(item.track),
        filePath: item.track.filePath,
        laneIndex: item.laneIndex,
        startSec: item.startSec,
        durationSec: mixtape.resolveTrackDurationSeconds(item.track),
        sourceStartSec: item.track.studioSourceWindow?.startSec ?? 0,
        sourceDurationSec: mixtape.resolveTrackSourceDurationSeconds(item.track),
        bpm: Number(item.track.originalBpm ?? item.track.bpm) || 124,
        pitchSemitones: item.track.pitchSemitones ?? 0,
        fadeInSec: fadeInByTrack.get(item.track.id) ?? 0,
        fadeOutSec: fadeOutByTrack.get(item.track.id) ?? 0
      })),
      sampleClips: mixtape.sampleClips.clips.value.flatMap((clip) => {
        const sourceTrack = mixtape.tracks.value.find((t) => t.id === clip.trackId)
        const filePath = clip.externalSource?.filePath ?? sourceTrack?.filePath ?? ''
        const durationSec = Math.max(0, clip.sourceEndSec - clip.sourceStartSec)
        if (!filePath || !(durationSec > 0)) return []
        return [
          {
            id: clip.id,
            title: clip.externalSource?.label ?? sourceTrack?.title ?? 'Sample',
            filePath,
            laneIndex: clip.laneIndex ?? 0,
            startSec: clip.startSec,
            durationSec,
            sourceStartSec: clip.sourceStartSec,
            gainDb: clip.gainDb,
            fadeInSec: clip.fadeInSec ?? 0,
            fadeOutSec: clip.fadeOutSec ?? 0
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
      tracks: buildDjSetTracks()
    }
    await window.electron.ipcRenderer.invoke('mixtape:export-rekordbox-set-xml', payload)
  }

  const exportEngineDjSet = async () => {
    if (!canExport.value || busy.value) return
    const songs = buildEngineDjSetSongs(buildDjSetTracks())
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
      tracks: buildDjSetTracks()
    }
    await window.electron.ipcRenderer.invoke('mixtape:export-traktor-set-nml', payload)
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

  return {
    exportAbletonProject,
    exportRekordboxSetXml,
    exportEngineDjSet,
    exportTraktorSetNml,
    exportSeratoCrate,
    exportM3u8Playlist,
    exportCueSheet,
    exportTracklistTxt,
    exportSetReportCsv
  }
}
