import type { MixtapeSampleClip } from './mixtapeSampleClips'
import { sampleWarpAt } from './mixtapeSampleWarp'

export const fadeRoles = ['fadeStart', 'fadeEnd'] as const
export type FadeRole = (typeof fadeRoles)[number]
export type VirtualDjFade = Partial<Record<FadeRole, number>>
export type VirtualDjFadeEntry = VirtualDjFade & { id: string; filePath: string }
export type VirtualDjFadeSelection = { rows: VirtualDjFadeEntry[] }

export function virtualDjClipSources(clips: readonly MixtapeSampleClip[]) {
  const groups = new Map<string, { first: MixtapeSampleClip; last: MixtapeSampleClip }>()
  const end = (c: MixtapeSampleClip) => c.startSec + c.sourceEndSec - c.sourceStartSec
  for (const clip of clips) {
    const id = clip.externalSource?.chapter?.occurrence
    if (!id) continue
    const group = groups.get(id)
    if (!group) groups.set(id, { first: clip, last: clip })
    else {
      if (clip.startSec < group.first.startSec) group.first = clip
      if (end(clip) > end(group.last)) group.last = clip
    }
  }
  const sourceAt = (c: MixtapeSampleClip, at: number) =>
    c.externalSource!.warp ? sampleWarpAt(c.externalSource!.warp, at, 'local').source : at
  return [...groups.entries()]
    .sort(([, a], [, b]) => a.first.startSec - b.first.startSec)
    .map(([id, { first, last }]) => {
      const media = first.externalSource!
      return {
        id: 'clip:' + id,
        filePath: media.filePath,
        title: media.label ?? '',
        artist: media.chapter!.artist,
        duration: media.warp?.at(-1)?.source ?? media.durationSec,
        fadeStart: sourceAt(first, first.sourceStartSec),
        fadeEnd: sourceAt(last, last.sourceEndSec)
      }
    })
}
