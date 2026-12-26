// Run: pnpm exec vitest run src/renderer/src/pages/modules/songPlayer/usePlaybackRangeController.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { computed, effectScope, nextTick, ref, shallowRef } from 'vue'
import { expect, it, onTestFinished, vi } from 'vitest'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { createSongBeatGridMapV2FromFixedGrid } from '@shared/songBeatGridMapV2'
import { buildLiteSongInfo } from '../../../../../main/services/songInfoLite'
import { usePlaybackRangeController } from './usePlaybackRangeController'
import { WebAudioPlayer } from './webAudioPlayer'

vi.mock('@renderer/utils/neteaseLocalFiles', () => ({ queueNeteaseAwarePlayingAnalysis: vi.fn() }))
vi.mock('./webAudioPlayer', () => ({
  WebAudioPlayer: class {
    play = vi.fn()
    pause = vi.fn()
    isPlaying = () => true
    getDuration = () => 100
  }
}))

async function enableSectionPlayback() {
  setActivePinia(createPinia())
  const runtime = useRuntimeStore()
  const beatGridMap = createSongBeatGridMapV2FromFixedGrid({ bpm: 120, downbeatBeatOffset: 0 })!
  runtime.playingData.playingSong = {
    ...buildLiteSongInfo('track.wav'),
    beatGridMap,
    songStructure: {
      formatVersion: 2,
      algorithmVersion: 32,
      source: 'algorithmic',
      durationSec: 100,
      beatGridSignature: beatGridMap.signature,
      sections: [
        [20, 40],
        [46, 70]
      ].map(([startSec, endSec]) => ({
        kind: 'drop' as const,
        startSec,
        endSec,
        startDownbeatOrdinal: startSec / 2,
        endDownbeatOrdinal: endSec / 2,
        confidence: 1,
        energy: 1,
        low: 1,
        high: 1,
        novelty: 1
      }))
    }
  }
  const { setting } = runtime
  setting.enablePlaybackRange = false
  setting.playbackRangeMode = 'section'
  setting.playbackRangeSectionKinds = ['drop']
  setting.playbackRangeSectionPreRollBars = 2
  const player = new WebAudioPlayer()
  const playerCurrentSeconds = ref(0)
  player.getCurrentTime = () => playerCurrentSeconds.value
  let previousTime = 0
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const controller = scope.run(() =>
    usePlaybackRangeController({
      runtime,
      audioPlayer: shallowRef(player),
      playerCurrentSeconds,
      playerWaveformDurationSec: computed(() => player.getDuration()),
      rangeStopTolerance: 0.05,
      getPreviousTime: () => previousTime,
      setPreviousTime: (value) => {
        previousTime = value
      },
      isManualSeekActive: () => false,
      clearManualSeekActive: vi.fn(),
      nextSong: vi.fn(),
      setSetting: vi.fn()
    })
  )!
  setting.enablePlaybackRange = true
  await nextTick()
  return { controller, player, setting }
}

it('开启区间播放和自动跳到下一段均提前两小节，结束时间保持不变', async () => {
  const { controller, player } = await enableSectionPlayback()
  expect(controller.resolvePlaybackRangeStartSec(100)).toBe(16)
  expect(player.play).toHaveBeenCalledExactlyOnceWith(16)
  expect(controller.playbackRangeLockedRanges.value).toEqual([
    { startPercent: 16, endPercent: 40 },
    { startPercent: 42, endPercent: 70 }
  ])
  controller.handlePlaybackRangeTimeUpdate(player, 40)
  expect(player.play).toHaveBeenLastCalledWith(42)
  expect(controller.playbackRangeHandleStartPercent.value).toBe(42)
  expect(player.pause).not.toHaveBeenCalled()
  controller.handlePlaybackRangeTimeUpdate(player, 70)
  expect(player.pause).toHaveBeenCalledOnce()
})

it('加大提前量时同步合并波形标记，已进入的区间不回跳，重叠处不断播', async () => {
  const { controller, player, setting } = await enableSectionPlayback()
  setting.playbackRangeSectionPreRollBars = 4
  await nextTick()
  expect(controller.playbackRangeLockedRanges.value).toEqual([{ startPercent: 12, endPercent: 70 }])
  controller.handlePlaybackRangeTimeUpdate(player, 40)
  expect(player.play).toHaveBeenCalledExactlyOnceWith(16)
  expect(player.pause).not.toHaveBeenCalled()
})

it('切回自定义区间或关闭区间时不再使用提前量', async () => {
  const { controller, player, setting } = await enableSectionPlayback()
  setting.startPlayPercent = 25
  setting.endPlayPercent = 50
  setting.playbackRangeMode = 'custom'
  await nextTick()
  expect(player.play).toHaveBeenLastCalledWith(25)
  expect(controller.resolvePlaybackRangeStartSec(100)).toBe(25)
  expect(controller.playbackRangeLockedRanges.value).toEqual([])
  setting.enablePlaybackRange = false
  await nextTick()
  expect(controller.resolvePlaybackRangeStartSec(100)).toBe(0)
  expect(controller.playbackRangeHandlesVisible.value).toBe(false)
})
