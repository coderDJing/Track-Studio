import { nextTick, ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { describe, expect, it } from 'vitest'
import {
  createSongBeatGridMapV2FromClips,
  createSongBeatGridMapV2FromFixedGrid,
  createSongBeatGridRuntimeV2,
  normalizeSongBeatGridMapV2
} from '@shared/songBeatGridMapV2'
import { useHorizontalBrowseDynamicBeatGridEdit } from './useHorizontalBrowseDynamicBeatGridEdit'

describe('horizontal browse v2 grid edit', () => {
  it('keeps a local preview when the song wrapper changes without a new grid', async () => {
    const grid = (bpm: number) =>
      createSongBeatGridMapV2FromFixedGrid({
        bpm,
        firstBeatMs: 100,
        downbeatBeatOffset: 0,
        source: 'manual'
      })!
    const song = ref({ filePath: 'test.wav', beatGridMap: grid(120) } as ISongInfo)
    const previewBeatGridMap = ref(grid(90))
    useHorizontalBrowseDynamicBeatGridEdit({
      enabled: () => true,
      song: () => song.value,
      previewBeatGridMap,
      previewBpm: ref(120),
      previewBpmInput: ref('120'),
      previewFirstBeatMs: ref(0),
      previewDownbeatBeatOffset: ref(0),
      previewStartSec: ref(0),
      previewWrapRef: ref(null),
      resolveCurrentSec: () => 0,
      resolvePreviewAnchorSec: () => 0,
      resolvePreviewDurationSec: () => 60,
      resolveVisibleDurationSec: () => 10,
      clampPreviewStart: (v) => v,
      schedulePreviewDraw: () => {},
      schedulePersistGridDefinition: () => {}
    })
    expect(previewBeatGridMap.value.signature).toBe(grid(120).signature)
    previewBeatGridMap.value = grid(127)
    song.value = { ...song.value, title: 'new display title' }
    await nextTick()
    expect(previewBeatGridMap.value.signature).toBe(grid(127).signature)
    song.value = { ...song.value, beatGridMap: grid(128) }
    await nextTick()
    expect(previewBeatGridMap.value.signature).toBe(grid(128).signature)
  })

  it('uses a single-clip v2 grid instead of the retired root first-beat projection', () => {
    const beatGridMap = createSongBeatGridMapV2FromFixedGrid({
      bpm: 120,
      firstBeatMs: 2000,
      downbeatBeatOffset: 0,
      source: 'analysis'
    })
    if (!beatGridMap) throw new Error('failed to create v2 grid fixture')
    expect(
      normalizeSongBeatGridMapV2(beatGridMap, { durationSec: 10, allowSingleClip: true })
    ).not.toBeNull()

    const previewBeatGridMap = ref(beatGridMap)
    const controller = useHorizontalBrowseDynamicBeatGridEdit({
      // 双轨模式不开放动态分段编辑，但播放竖线设为四拍线仍必须使用同一份 v2 网格。
      enabled: () => false,
      autoSyncFromSong: false,
      song: () => null,
      previewBeatGridMap,
      previewBpm: ref(120),
      previewBpmInput: ref('120'),
      previewFirstBeatMs: ref(0),
      previewDownbeatBeatOffset: ref(0),
      previewStartSec: ref(0),
      previewWrapRef: ref({
        getBoundingClientRect: () => ({ left: 0, width: 1000 })
      } as unknown as HTMLDivElement),
      resolveCurrentSec: () => 0,
      resolvePreviewAnchorSec: () => 0,
      resolvePreviewDurationSec: () => 0,
      resolveVisibleDurationSec: () => 10,
      clampPreviewStart: (value) => value,
      schedulePreviewDraw: () => {},
      schedulePersistGridDefinition: () => {}
    })

    expect(
      normalizeSongBeatGridMapV2(previewBeatGridMap.value, { allowSingleClip: true })
    ).not.toBeNull()
    expect(controller.hasV2GridMap.value).toBe(true)
    expect(controller.isDynamic.value).toBe(false)
    expect(controller.setActiveGridDownbeatLineAtSec(2)).toBe(true)
  })

  it('places a downbeat line at the playhead inside later clips of a dynamic beat grid', () => {
    const dynamicMap = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0, bpm: 120, downbeatBeatOffset: 0 },
        { startSec: 10, anchorSec: 10.1, bpm: 150, downbeatBeatOffset: 2 }
      ],
      'manual',
      { durationSec: 30, allowSingleClip: true }
    )
    if (!dynamicMap) throw new Error('failed to create dynamic grid fixture')

    const previewBeatGridMap = ref(dynamicMap)
    const controller = useHorizontalBrowseDynamicBeatGridEdit({
      enabled: () => false,
      autoSyncFromSong: false,
      song: () => null,
      previewBeatGridMap,
      previewBpm: ref(120),
      previewBpmInput: ref('120'),
      previewFirstBeatMs: ref(0),
      previewDownbeatBeatOffset: ref(0),
      previewStartSec: ref(0),
      previewWrapRef: ref({
        getBoundingClientRect: () => ({ left: 0, width: 1000 })
      } as unknown as HTMLDivElement),
      resolveCurrentSec: () => 20.03,
      resolvePreviewAnchorSec: () => 20.03,
      resolvePreviewDurationSec: () => 30,
      resolveVisibleDurationSec: () => 10,
      clampPreviewStart: (value) => value,
      schedulePreviewDraw: () => {},
      schedulePersistGridDefinition: () => {}
    })

    expect(controller.setActiveGridDownbeatLineAtSec(20.03)).toBe(true)
    const runtime = createSongBeatGridRuntimeV2(previewBeatGridMap.value, 30)
    const targetLine = runtime?.lines.find((line) => Math.abs(line.sec - 20.03) <= 0.0001)
    expect(targetLine?.level).toBe('downbeat')
  })
})
