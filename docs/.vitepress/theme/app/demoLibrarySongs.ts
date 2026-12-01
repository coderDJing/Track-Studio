import type { ISongInfo } from 'src/types/globals'
import {
  normalizeWaveformSurfaceData,
  type WaveformListPreviewData
} from '@shared/waveformSurfaceCache'
import sessions from './studioSessions.json'
import { registerDemoListPreview } from './demoIpc'
import { DEMO_TRACKS } from './demoSongs'

// 曲目信息及预览波形来自截图中的 Dance Selections 歌单。
export const DEMO_LIBRARY_SONGS: ISongInfo[] = sessions.map((track, index) => ({
  ...track,
  filePath: `demo://track-studio/Dance Selections/${track.fileName}`,
  cover: null,
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: track.fileFormat,
  playlistTrackNumber: index + 1
}))

export const DEMO_EXTERNAL_SONGS: ISongInfo[] = DEMO_LIBRARY_SONGS.map((song) => ({
  ...song,
  filePath: `E:/PIONEER/Contents/${song.fileName}`
}))

const firstDeckSong = DEMO_TRACKS[0].song
export const DEMO_PLAYER_SONGS: ISongInfo[] = [
  firstDeckSong,
  ...DEMO_LIBRARY_SONGS.filter((song) => song.fileName !== firstDeckSong.fileName)
]

let loaded: Promise<void> | null = null
// 把每首歌的 listPreview 登记给 IPC 替身，SongListRows 通过 waveform-list-preview-cache:batch 取
export const loadDemoLibraryPreviews = (baseUrl: string) => {
  if (!loaded) {
    loaded = fetch(`${baseUrl}studio-sessions-previews.json?v=dance-selections`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`list previews ${res.status}`)
        const previews = (await res.json()) as Record<string, Record<string, unknown>>
        sessions.forEach((track, index) => {
          const raw = previews[track.title]
          if (!raw) return
          // JSON 里的数组还原成 Uint8Array，再按应用的规范化函数读一遍
          const revived = Object.fromEntries(
            Object.entries(raw).map(([key, value]) => [
              key,
              Array.isArray(value) ? Uint8Array.from(value as number[]) : value
            ])
          )
          const data = normalizeWaveformSurfaceData<WaveformListPreviewData>(revived, 'listPreview')
          if (data) {
            registerDemoListPreview(DEMO_LIBRARY_SONGS[index].filePath, data)
            registerDemoListPreview(DEMO_EXTERNAL_SONGS[index].filePath, data)
          }
        })
      })
      .catch((error: unknown) => {
        console.error('Failed to load list previews:', error)
      })
  }
  return loaded
}
