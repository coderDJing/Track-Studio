// Run: pnpm exec vitest run src/renderer/src/pages/modules/songPlayer/playbackSeek.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { ref, shallowRef } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import { buildLiteSongInfo } from '../../../../../main/services/songInfoLite'
import { usePlayerQueueNavigation } from './usePlayerQueueNavigation'
import type { WebAudioPlayer } from './webAudioPlayer'

vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
afterEach(() => emitter.all.clear())

function setup(position = 20.375) {
  setActivePinia(createPinia())
  const runtime = useRuntimeStore()
  const first = { ...buildLiteSongInfo('first.wav'), bpm: 128 }
  const second = { ...buildLiteSongInfo('second.wav'), bpm: 120 }
  runtime.playingData.playingSong = first
  runtime.playingData.playingSongListData = [first, second]
  runtime.playerReady = true
  const player = {
    getDuration: () => 60,
    getCurrentTime: () => position,
    seek: vi.fn((target: number, _manual: boolean) => {
      position = target
    }),
    pause: vi.fn()
  }
  const requestLoadSong = vi.fn()
  const controls = usePlayerQueueNavigation({
    runtime,
    audioPlayer: shallowRef(player as unknown as WebAudioPlayer),
    isInternalSongChange: ref(false),
    requestLoadSong
  })
  return { runtime, player, controls, requestLoadSong }
}

it('默认快进 10 秒、快退 5 秒，分别更换单位后按当前歌的速度连续跳转', () => {
  const { runtime, player, controls } = setup()
  controls.fastForward()
  expect(player.getCurrentTime()).toBe(30.375)
  controls.fastBackward()
  expect(player.getCurrentTime()).toBe(25.375)
  runtime.setting.fastForwardUnit = 'bars'
  controls.fastForward()
  expect(player.seek).toHaveBeenLastCalledWith(40.375, true)
  controls.fastBackward()
  expect(player.getCurrentTime()).toBe(35.375)
  runtime.setting.fastBackwardUnit = 'bars'
  controls.fastBackward()
  expect(player.seek).toHaveBeenLastCalledWith(27.875, true)
  runtime.playingData.playingSong = runtime.playingData.playingSongListData[1]
  controls.fastForward()
  expect(player.seek).toHaveBeenLastCalledWith(43.875, true)
  runtime.setting.fastForwardBars = 2
  controls.fastForward()
  expect(player.seek).toHaveBeenLastCalledWith(47.875, true)
  expect(player.pause).not.toHaveBeenCalled()
})

it('流媒体时长未知时仍可按秒快退，按小节需等时长就绪', () => {
  const { runtime, player, controls } = setup(12)
  player.getDuration = () => 0
  controls.fastBackward()
  expect(player.seek).toHaveBeenCalledExactlyOnceWith(7, true)
  runtime.setting.fastBackwardUnit = 'bars'
  controls.fastBackward()
  expect(player.seek).toHaveBeenCalledOnce()
})

it('快退裁切到曲首，切歌期间和播放器未就绪时不跳转', () => {
  const { runtime, player, controls } = setup(1)
  runtime.setting.fastBackwardUnit = 'bars'
  controls.fastBackward()
  expect(player.seek).toHaveBeenCalledExactlyOnceWith(0, true)
  runtime.isSwitchingSong = true
  controls.fastForward()
  runtime.isSwitchingSong = false
  runtime.playerReady = false
  controls.fastBackward()
  expect(player.seek).toHaveBeenCalledOnce()
})

it.each(['seconds', 'bars'] as const)('%s 越过曲尾时遵守自动切歌设置', (unit) => {
  const { runtime, player, controls, requestLoadSong } = setup(59)
  runtime.setting.fastForwardUnit = unit
  runtime.setting.autoPlayNextSong = false
  controls.fastForward()
  expect(player.seek).toHaveBeenCalledExactlyOnceWith(60, true)
  expect(player.pause).toHaveBeenCalledOnce()
  expect(requestLoadSong).not.toHaveBeenCalled()
  runtime.setting.autoPlayNextSong = true
  controls.fastForward()
  expect(requestLoadSong).toHaveBeenCalledExactlyOnceWith('second.wav')
  expect(runtime.playingData.playingSong?.filePath).toBe('second.wav')
})

it('没有可用节拍时在当前窗口提示，不改变试听位置或切歌', () => {
  const { runtime, player, controls, requestLoadSong } = setup(59)
  runtime.setting.fastForwardUnit = 'bars'
  runtime.playingData.playingSong = buildLiteSongInfo('first.wav')
  const mainHint = vi.fn()
  const miniHint = vi.fn()
  emitter.on('songsArea/clipboardHint', mainHint)
  emitter.on('player/barJumpUnavailable', miniHint)
  controls.fastForward()
  expect(mainHint).toHaveBeenCalledExactlyOnceWith({ message: 'player.barJumpUnavailable' })
  expect(miniHint).not.toHaveBeenCalled()
  runtime.miniPlayerSession.open = true
  controls.fastForward()
  expect(miniHint).toHaveBeenCalledOnce()
  expect(mainHint).toHaveBeenCalledOnce()
  expect(player.getCurrentTime()).toBe(59)
  expect(requestLoadSong).not.toHaveBeenCalled()
})
