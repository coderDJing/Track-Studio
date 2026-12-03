import { onUnmounted } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { RendererFilePathMap } from '@renderer/utils/filePathComparison'
import { retainQueueOrigin } from '@renderer/utils/playbackQueueSnapshot'
import emitter from '@renderer/utils/mitt'

type SongMetadataPatch = Pick<ISongInfo, 'filePath'> & Partial<ISongInfo>
export type SongMetadataUpdate = { song: SongMetadataPatch; oldFilePath?: string }

export function indexSongMetadataUpdates(updates: SongMetadataUpdate[]) {
  const sources = new RendererFilePathMap<SongMetadataPatch>()
  const targets = new RendererFilePathMap<SongMetadataPatch>()
  for (const update of updates) {
    if (!update?.song?.filePath) continue
    sources.set(update.oldFilePath ?? update.song.filePath, update.song)
    targets.set(update.song.filePath, update.song)
  }
  function patchRow(row: ISongInfo) {
    const song = sources.get(row.filePath) ?? targets.get(row.filePath)
    if (!song || (Object.keys(song) as (keyof ISongInfo)[]).every((key) => row[key] === song[key]))
      return row
    return { ...row, ...song }
  }
  function patchRows(rows: ISongInfo[]) {
    let next = rows
    rows.forEach((row, index) => {
      const updated = patchRow(row)
      if (updated === row) return
      if (next === rows) next = [...rows]
      next[index] = updated
    })
    return next
  }
  return { sources, patchRow, patchRows }
}

export function useSongMetadataBatch() {
  const runtime = useRuntimeStore()
  function handle({ updates }: { updates?: SongMetadataUpdate[] }) {
    if (!Array.isArray(updates) || !updates.length) return
    const batch = indexSongMetadataUpdates(updates)
    const playing = runtime.playingData
    if (playing.playingSong) {
      const next = batch.patchRow(playing.playingSong)
      if (next !== playing.playingSong) playing.playingSong = next
    }
    const queue = playing.playingSongListData
    const nextQueue = batch.patchRows(queue)
    if (nextQueue !== queue) playing.playingSongListData = retainQueueOrigin(queue, nextQueue)
    const external = runtime.externalPlaylist.songs
    const nextExternal = batch.patchRows(external)
    if (nextExternal !== external) runtime.externalPlaylist.songs = nextExternal
    emitter.emit('songsArea/metadataBatch', batch)
    for (const [oldFilePath, song] of batch.sources) {
      emitter.emit('songMetadataUpdated', { filePath: song.filePath, oldFilePath })
    }
  }
  emitter.on('metadataBatchUpdated', handle)
  onUnmounted(() => emitter.off('metadataBatchUpdated', handle))
}
