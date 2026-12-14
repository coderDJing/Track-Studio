import { resolveMixtapeChapterTitle, type MixtapeChapterTrackInput } from './mixtapeChapterText'
import type { MixtapeMixFormat } from './mixtapeStudioExport'

export type MixtapeSplitTrackSlice = {
  index: number
  total: number
  startSample: number
  endSample: number
  title: string
  artist: string
  album: string
  fileName: string
}

function sanitizeSegment(raw: string): string {
  return String(raw || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function planMixtapeSplitTrackSlices(input: {
  chapters: readonly MixtapeChapterTrackInput[]
  sampleRate: number
  totalFrames: number
  format: MixtapeMixFormat
  album: string
  trimStartFrame?: number
}): MixtapeSplitTrackSlice[] {
  const { chapters, sampleRate, totalFrames, format, album, trimStartFrame = 0 } = input
  if (!(sampleRate > 0) || !(totalFrames > 0) || chapters.length < 2) return []

  const entries = chapters
    .flatMap((chapter) => {
      if (chapter.entrySec === null) return []
      const sec = chapter.entrySec ?? chapter.startSec
      if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return []
      return [
        {
          sec,
          title: resolveMixtapeChapterTitle(chapter),
          artist: String(chapter.artist || '').trim()
        }
      ]
    })
    .sort((a, b) => a.sec - b.sec)

  if (entries.length < 2) return []

  const rawSlices: Array<{
    startSample: number
    endSample: number
    title: string
    artist: string
  }> = []

  for (let i = 0; i < entries.length; i += 1) {
    const startSample =
      i === 0
        ? Math.max(0, Math.min(totalFrames, Math.round(trimStartFrame)))
        : Math.max(0, Math.min(totalFrames, Math.round(entries[i].sec * sampleRate)))
    const nextStartSample =
      i + 1 < entries.length
        ? Math.max(0, Math.min(totalFrames, Math.round(entries[i + 1].sec * sampleRate)))
        : totalFrames
    if (nextStartSample <= startSample) continue
    rawSlices.push({
      startSample,
      endSample: nextStartSample,
      title: entries[i].title,
      artist: entries[i].artist
    })
  }

  if (rawSlices.length < 2) return []
  const total = rawSlices.length
  const padWidth = Math.max(2, String(total).length)
  const cleanAlbum = sanitizeSegment(album) || 'Mixtape'

  return rawSlices.map((slice, idx) => {
    const order = String(idx + 1).padStart(padWidth, '0')
    const nameCore = sanitizeSegment(
      slice.artist ? `${slice.artist} - ${slice.title}` : slice.title
    )
    const fileName = `${order} - ${nameCore || `Track ${order}`}.${format}`
    return {
      index: idx + 1,
      total,
      startSample: slice.startSample,
      endSample: slice.endSample,
      title: slice.title,
      artist: slice.artist,
      album: cleanAlbum,
      fileName
    }
  })
}
