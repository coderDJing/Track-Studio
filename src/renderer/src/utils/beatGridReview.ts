import { shallowReactive } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import type { SongBeatGridQuality } from '@shared/beatGridQuality'
import { rendererFilePathKey } from './filePathComparison'

const prefix = 'trackStudio.beatGridReview:'
const marks = shallowReactive(new Map<string, string | null>())

window.addEventListener('storage', ({ key, storageArea }) => {
  if (storageArea !== localStorage) return
  if (key === null) marks.clear()
  else if (key.startsWith(prefix)) marks.delete(key)
})

const keyFor = (song: ISongInfo) =>
  prefix + rendererFilePathKey(song.neteaseLocalPath || song.filePath)

const signatureFor = (song: ISongInfo, quality: SongBeatGridQuality) =>
  JSON.stringify([
    song.beatGridMap?.signature,
    song.bpm,
    song.firstBeatMs ?? 0,
    song.downbeatBeatOffset ?? 0,
    song.timeBasisOffsetMs ?? 0,
    quality.reason,
    quality.sinceSec,
    quality.clipIndex
  ])

export function isGridReviewed(song: ISongInfo, quality: SongBeatGridQuality): boolean {
  const key = keyFor(song)
  if (!marks.has(key)) marks.set(key, localStorage.getItem(key))
  const mark = marks.get(key)
  return !!mark && mark === signatureFor(song, quality)
}

export function confirmGridReview(song: ISongInfo, quality: SongBeatGridQuality): () => void {
  const key = keyFor(song)
  const signature = signatureFor(song, quality)
  localStorage.setItem(key, signature)
  marks.set(key, signature)
  return () => {
    if (localStorage.getItem(key) !== signature) return
    localStorage.removeItem(key)
    marks.set(key, null)
  }
}
