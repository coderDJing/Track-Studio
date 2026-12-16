import { inject, ref, type Ref } from 'vue'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import type { StudioFxRange } from '@shared/mixtapeStudioTransitionFx'
import openContextMenu from '../../components/rightClickMenu'
import { studioPointMenuKey } from './studioPointMenu'

export function hasSampleAdjustments(clip: MixtapeSampleClip): boolean {
  return (
    clip.gainDb !== 0 ||
    clip.pitchSemitones !== undefined ||
    (clip.fadeInSec ?? 0) > 0 ||
    (clip.fadeOutSec ?? 0) > 0
  )
}

export function resetSampleAdjustments(clip: MixtapeSampleClip): MixtapeSampleClip {
  const next: MixtapeSampleClip = { ...clip, gainDb: 0 }
  delete next.pitchSemitones
  delete next.fadeInSec
  delete next.fadeOutSec
  delete next.fadeInBend
  delete next.fadeOutBend
  return next
}

type MenuProps = {
  clips: MixtapeSampleClip[]
  busy: boolean
  snapSec: (sec: number) => number
  pxPerSec: number
  input: { active: Readonly<Ref<boolean>> }
}
export function useSampleClipMenu(props: MenuProps) {
  const scratchMenu = ref<{ id: string; at: number; anchor: HTMLElement; x: number; y: number }>()
  const points = inject(studioPointMenuKey)
  function insertScratch(range: StudioFxRange, beats: number) {
    const menu = scratchMenu.value
    scratchMenu.value = undefined
    if (menu && !props.busy) points?.insertSampleScratch(menu.id, menu.at, range, beats)
  }
  async function askSampleAction(
    event: MouseEvent,
    clip: MixtapeSampleClip,
    selectedClips: MixtapeSampleClip[],
    canJoin: boolean
  ) {
    if (props.busy) return
    const anchor = event.currentTarget as HTMLElement
    const raw =
      clip.startSec + (event.clientX - anchor.getBoundingClientRect().left) / props.pxPerSec
    const point = event.altKey || event.ctrlKey || event.metaKey ? raw : props.snapSec(raw)
    const canBounce =
      !props.input.active.value &&
      selectedClips.length > 1 &&
      selectedClips.some((c) => c.id === clip.id)
    const item = await openContextMenu({
      fitContent: true,
      clickEvent: event,
      menuArr: [
        [
          ...(!props.input.active.value
            ? [
                ...(points
                  ? [{ menuName: 'mixtape.studio.scratchAddMenu' as const, shortcutKey: 'W' }]
                  : []),
                { menuName: 'mixtape.studio.voiceoverAutoFit' as const, shortcutKey: 'A' },
                { menuName: 'mixtape.studio.splitSample' as const },
                ...(canJoin ? [{ menuName: 'mixtape.studio.joinSample' as const }] : []),
                { menuName: 'mixtape.studio.duplicateSample' as const }
              ]
            : []),
          { menuName: clip.lastBeatEcho ? 'mixtape.removeSampleEcho' : 'mixtape.sampleEcho' },
          ...(hasSampleAdjustments(clip)
            ? [{ menuName: 'mixtape.studio.resetSampleClip' as const }]
            : []),
          ...(canBounce ? [{ menuName: 'mixtape.studio.bounceSelected' as const }] : []),
          { menuName: 'mixtape.sampleExport' }
        ],
        [
          {
            menuName: canBounce
              ? 'mixtape.studio.removeSelectedSamples'
              : 'mixtape.studio.removeSample'
          }
        ]
      ]
    })
    if (item === 'cancel' || !props.clips.some((c) => c.id === clip.id) || props.busy) return
    if (item.menuName === 'mixtape.studio.scratchAddMenu') {
      if (anchor.isConnected)
        scratchMenu.value = {
          id: clip.id,
          at:
            point >= clip.startSec &&
            point < clip.startSec + clip.sourceEndSec - clip.sourceStartSec
              ? point
              : raw,
          anchor,
          x: event.clientX,
          y: event.clientY
        }
      return
    }

    return { item, point }
  }
  return { scratchMenu, insertScratch, askSampleAction }
}
