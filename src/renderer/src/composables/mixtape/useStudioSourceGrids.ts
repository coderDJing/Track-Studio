import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import type { Ref } from 'vue'
import { resolveUsableSongStructure } from '@shared/songStructure'
import {
  readStudioSourceGrid,
  studioSourceGridRevision as revision,
  type StudioSourceGrid
} from '@shared/mixtapeStudioSourceGrid'
import { projectSongBeatGridMapV2ToFixedGrid } from '@shared/songBeatGridMapV2'
import type { useMixtape } from '../useMixtape'
import type { MixtapeRawItem, MixtapeTrack } from './types'
import type { MixtapeGainEnvelopeEditor } from './useGainEnvelopeEditor'
import type { MixtapeBeatAlignGridDefinitionPayload } from './mixtapeBeatAlignGridDefinitionSave'

export function withStudioGrid(
  track: MixtapeTrack,
  grid: StudioSourceGrid,
  structure?: MixtapeTrack['studioSongStructure']
): MixtapeTrack {
  const projection = projectSongBeatGridMapV2ToFixedGrid(grid.beatGridMap)!
  return {
    ...track,
    ...projection,
    studioSongStructure: resolveUsableSongStructure({ ...grid, songStructure: structure }),
    beatGridMap: grid.beatGridMap,
    timeBasisOffsetMs: grid.timeBasisOffsetMs,
    gridBaseBpm: projection.bpm,
    originalBpm: projection.bpm
  }
}

export function useStudioSourceGrids(
  mix: ReturnType<typeof useMixtape>,
  busy: Ref<boolean>,
  close: () => void,
  push: MixtapeGainEnvelopeEditor['pushExternalUndoStep'],
  notify: (text: string) => void
) {
  const rawFor = (id: string) => mix.mixtapeRawItems.value.find((item) => item.id === id)
  const error = () => notify(mix.t('mixtape.studio.sourceGridError'))
  async function change(
    track: MixtapeTrack,
    next: StudioSourceGrid,
    kind: 'library' | 'edit' | 'reset'
  ) {
    const playlistId = mix.mixtapePlaylistId.value
    const itemId = track.id
    const filePath = rawFor(itemId)?.filePath
    const before = readStudioSourceGrid(track)
    const after = readStudioSourceGrid(next)
    if (!before || !after || !filePath || revision(before) === revision(after)) return false
    async function write(from: StudioSourceGrid, to: StudioSourceGrid, action: typeof kind) {
      if (busy.value || mix.outputRunning.value || playlistId !== mix.mixtapePlaylistId.value)
        return false
      const raw = rawFor(itemId)
      const current = readStudioSourceGrid(mix.tracks.value.find((t) => t.id === itemId))
      if (
        !raw?.studioGridPinned ||
        !sameRendererFilePath(raw.filePath ?? '', filePath) ||
        !current ||
        revision(current) !== revision(from)
      )
        return false
      const pending = raw.availableGrid,
        structure = raw.availableStructure
      busy.value = true
      try {
        const result: MixtapeRawItem[] | false = await window.electron.ipcRenderer.invoke(
          'mixtape:studio-apply-source-grids',
          {
            playlistId,
            changes: [
              {
                itemId,
                filePath,
                expected: revision(from),
                revision: revision(to),
                action,
                grid: action === 'edit' ? to : undefined
              }
            ]
          }
        )
        if (playlistId !== mix.mixtapePlaylistId.value) return false
        const fresh = result && result.find((row) => row.id === itemId)
        if (!fresh) {
          await mix.refreshStudioSources()
          error()
          return false
        }
        close()
        mix.handleTransportStop()
        const latest = rawFor(itemId)
        if (!latest || !sameRendererFilePath(latest.filePath ?? '', filePath)) return false
        // A library event may have arrived while the main process was reading the source.
        if (latest.availableGrid !== pending || latest.availableStructure !== structure) {
          const library = latest.availableGrid ?? from
          const analysis = latest.availableGrid
            ? latest.availableStructure
            : latest.studioSongStructure
          const active = revision(library) === revision(to)
          fresh.availableGrid = active ? undefined : library
          fresh.availableStructure = active ? undefined : analysis
          if (active) fresh.studioSongStructure = analysis
        }
        mix.tracks.value = mix.tracks.value.map((t) =>
          t.id === itemId ? withStudioGrid(t, to, fresh.studioSongStructure) : t
        )
        mix.mixtapeRawItems.value = mix.mixtapeRawItems.value.map((item) =>
          item.id === itemId
            ? {
                ...item,
                canonicalGrid: fresh.canonicalGrid,
                originalSourceGrid: fresh.originalSourceGrid,
                studioSongStructure: fresh.studioSongStructure,
                availableGrid: fresh.availableGrid,
                availableStructure: fresh.availableStructure,
                infoJson: fresh.infoJson
              }
            : item
        )
        mix.refreshMixtapeTrackDerivedUi()
        return true
      } catch (cause) {
        console.error('[mixtape] source grid update failed', cause)
        error()
        return false
      } finally {
        busy.value = false
      }
    }
    if (!(await write(before, after, kind))) return false
    // Redo replays the accepted grid even if the library has since been analysed again.
    push(
      () => write(after, before, 'edit'),
      () => write(before, after, 'edit')
    )
    notify(
      mix.t(kind === 'reset' ? 'mixtape.studio.gridResetDone' : 'mixtape.studio.gridSaved', {
        track: mix.resolveTrackTitle(track)
      })
    )
    return true
  }
  function save(payload: MixtapeBeatAlignGridDefinitionPayload) {
    const track = mix.beatAlignTrack.value
    if (!track || !rawFor(track.id)?.studioGridPinned)
      return mix.handleBeatAlignGridDefinitionSave(payload)
    const grid = readStudioSourceGrid({ ...payload, timeBasisOffsetMs: track.timeBasisOffsetMs })
    if (grid) void change(track, grid, 'edit')
  }
  return { change, save }
}
