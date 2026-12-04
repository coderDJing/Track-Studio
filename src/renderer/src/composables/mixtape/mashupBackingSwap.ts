import { gainMatchedPart, sumMashupParts } from './mashupAudio'
import type { LibraryMatch } from '@shared/mixtapeLibraryMatch'
import { backingSwapFrames, blendBacking } from '@shared/mixtapeBackingSwap'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import type { useMixtape } from '../useMixtape'
import type { MashupPair } from './mashupPair'
import { stereoPcm } from './timelineStemWindows'

export type BackingParts = {
  from: AudioBuffer
  to: AudioBuffer
  bass: { from: AudioBuffer; to: AudioBuffer }
}

export async function prepareBackingParts(
  mix: ReturnType<typeof useMixtape>,
  clip: MixtapeSampleClip,
  match: LibraryMatch,
  bpm: number,
  base: AudioBuffer,
  stale: () => boolean
): Promise<BackingParts> {
  const duration = clip.sourceEndSec - clip.sourceStartSec
  const align = (audio: AudioBuffer) => gainMatchedPart(audio, base.length, base.sampleRate)
  const local = async (kinds: MixtapeSampleClip['kind'][]) => {
    const clips = kinds.map((kind) => ({ ...clip, kind, id: crypto.randomUUID() }))
    if (stale()) throw Error('MIXTAPE_CANCELLED')
    const audio = await mix.transitionAudio.render(
      {
        start: 0,
        end: duration,
        trackIds: clips.map((c) => 'sample:' + c.id),
        previewSample: clips
      },
      stale
    )
    return align(audio)
  }
  const from = await local(['drums', 'inst'])
  const fromBass = await local(['bass'])
  if (stale()) throw Error('MIXTAPE_CANCELLED')
  const speed = match.speed ?? bpm / match.bpm
  const pcm: { bed: Uint8Array; bass: Uint8Array } | null =
    await window.electron.ipcRenderer.invoke('mixtape:library-backing', {
      filePath: match.filePath,
      stems: match.stems,
      start: match.start,
      end: match.start + duration * speed,
      shift: match.shift,
      speed,
      splitBacking: true,
      alternate: true
    })
  if (!pcm || stale()) throw Error('MIXTAPE_CANCELLED')
  const to = await align(stereoPcm(pcm.bed))
  return { from, to, bass: { from: fromBass, to: await align(stereoPcm(pcm.bass)) } }
}

export function swapMashupPair(
  pair: MashupPair,
  parts: BackingParts,
  beats: number[],
  beat: number
): MashupPair {
  const [vocal, backing] = pair.parts
  const { from, to, bass } = parts
  const options = { numberOfChannels: 2, length: backing.length, sampleRate: backing.sampleRate }
  const transition = new AudioBuffer(options)
  const window = backingSwapFrames(beats, beat, backing.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const blended = transition.getChannelData(ch)
    blendBacking(from.getChannelData(ch), to.getChannelData(ch), blended, window, 0, 1, {
      from: bass.from.getChannelData(ch),
      to: bass.to.getChannelData(ch)
    })
  }
  return {
    ...pair,
    mixed: sumMashupParts(vocal, transition),
    parts: [vocal, transition],
    swap: { ...parts, beats, beat }
  }
}
