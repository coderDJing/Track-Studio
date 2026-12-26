import { nextTick, reactive, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { ISongInfo } from 'src/types/globals'
import { createEmptyHorizontalBrowseTransportSnapshot } from '@shared/horizontalBrowseTransport'
import { useHorizontalBrowseDeckPreselection } from './useHorizontalBrowseDeckPreselection'

const song = (filePath: string) => ({ filePath }) as ISongInfo

const gate = () => {
  let release!: () => void
  const task = new Promise<void>((resolve) => {
    release = resolve
  })
  return { task, release }
}

const setup = (initialEditMode = true) => {
  const state = reactive(createEmptyHorizontalBrowseTransportSnapshot())
  const topSong = ref<ISongInfo | null>(null)
  const bottomSong = ref<ISongInfo | null>(null)
  const editMode = ref(initialEditMode)
  const activateMaster = vi.fn(async (deck: 'top' | 'bottom') => {
    state.leaderDeck = deck
  })
  const activateBeatSync = vi.fn(
    async (deck: 'top' | 'bottom', desired: boolean, isCurrent: () => boolean) => {
      if (isCurrent()) state[deck].syncEnabled = desired
    }
  )
  const selection = useHorizontalBrowseDeckPreselection({
    editMode: () => editMode.value,
    resolveDeckSong: (deck) => (deck === 'top' ? topSong.value : bottomSong.value),
    resolveDeckSnapshot: (deck) => state[deck],
    resolveLeaderDeck: () => state.leaderDeck,
    touchDeckInteraction: vi.fn(),
    activateMaster,
    activateBeatSync
  })
  return { state, topSong, bottomSong, editMode, activateMaster, activateBeatSync, selection }
}

describe('empty deck sync preselection', () => {
  it('shares the default sync activation when play is requested as the first audio arrives', async () => {
    const { state, bottomSong, activateBeatSync, selection } = setup(false)
    bottomSong.value = song('bottom.mp3')
    state.top.loaded = true
    state.top.bpm = state.bottom.bpm = 120
    expect(selection.prepareBeatSyncForPlay('bottom')).toBeUndefined()
    state.bottom.loaded = true
    const activation = selection.prepareBeatSyncForPlay('bottom')
    expect(activation).toBeDefined()
    expect(selection.prepareBeatSyncForPlay('bottom')).toBe(activation)
    await activation
    expect(state.bottom.syncEnabled).toBe(true)
    expect(activateBeatSync).toHaveBeenCalledOnce()
    expect(selection.prepareBeatSyncForPlay('bottom')).toBeUndefined()
  })

  it('turns off retained Beat Sync on an ejected deck without preselecting it again', async () => {
    const { state, activateBeatSync, selection } = setup()
    state.bottom.syncEnabled = true

    await selection.triggerDeckBeatSync('bottom')
    await nextTick()

    expect(activateBeatSync).toHaveBeenCalledOnce()
    expect(state.bottom.syncEnabled).toBe(false)
    expect(selection.pendingBeatSync.bottom).toBe(false)
  })

  it('keeps Master pending until the selected deck audio is loaded', async () => {
    const { state, bottomSong, activateMaster, selection } = setup()
    state.leaderDeck = 'top'
    await selection.toggleDeckMaster('bottom')
    expect(selection.pendingMasterDeck.value).toBe('bottom')
    expect(state.leaderDeck).toBe('top')

    bottomSong.value = song('bottom.mp3')
    await nextTick()
    expect(activateMaster).not.toHaveBeenCalled()

    state.bottom.loaded = true
    await nextTick()
    await vi.waitFor(() => expect(selection.pendingMasterDeck.value).toBeNull())
    expect(activateMaster).toHaveBeenCalledOnce()
    expect(state.leaderDeck).toBe('bottom')
  })

  it('allows cancellation before a track is loaded', async () => {
    const { state, activateMaster, selection } = setup()
    await selection.toggleDeckMaster('bottom')
    await selection.toggleDeckMaster('bottom')
    state.bottom.loaded = true
    await nextTick()
    expect(selection.pendingMasterDeck.value).toBeNull()
    expect(activateMaster).not.toHaveBeenCalled()
  })

  it('reports failed audio loading without switching Master', async () => {
    const { state, bottomSong, activateMaster, selection } = setup()
    state.leaderDeck = 'top'
    await selection.toggleDeckMaster('bottom')
    bottomSong.value = song('broken.mp3')
    state.bottom.decoding = true
    await nextTick()
    state.bottom.decoding = false
    await nextTick()

    expect(selection.failedMasterDeck.value).toBe('bottom')
    expect(selection.pendingMasterDeck.value).toBe('bottom')
    expect(state.leaderDeck).toBe('top')
    expect(activateMaster).not.toHaveBeenCalled()

    await selection.toggleDeckMaster('bottom')
    expect(selection.failedMasterDeck.value).toBeNull()
    expect(selection.pendingMasterDeck.value).toBeNull()
  })

  it('waits for both loaded tracks with BPM before enabling Beat Sync', async () => {
    const { state, topSong, bottomSong, activateBeatSync, selection } = setup()
    await selection.triggerDeckBeatSync('bottom')
    bottomSong.value = song('bottom.mp3')
    state.bottom.loaded = true
    state.bottom.bpm = 128
    await nextTick()
    expect(activateBeatSync).not.toHaveBeenCalled()

    topSong.value = song('top.mp3')
    state.top.loaded = true
    state.top.bpm = 128
    await nextTick()
    await vi.waitFor(() => expect(selection.pendingBeatSync.bottom).toBe(false))
    expect(activateBeatSync).toHaveBeenCalledOnce()
    expect(state.bottom.syncEnabled).toBe(true)
  })
})

describe('dual mode default beat sync', () => {
  it.each(['top', 'bottom'] as const)(
    '等待 Sync 快照期间更换 %s 的歌，旧命令不能对齐新组合',
    async (changedDeck) => {
      const { topSong, bottomSong, selection, state, activateBeatSync } = setup()
      topSong.value = song('top.mp3')
      bottomSong.value = song('bottom.mp3')
      const block = gate()
      activateBeatSync.mockImplementationOnce(async (deck, desired, isCurrent) => {
        await block.task
        if (isCurrent()) state[deck].syncEnabled = desired
      })
      const pending = selection.triggerDeckBeatSync('top')
      const changed = changedDeck === 'top' ? topSong : bottomSong
      changed.value = song('other.mp3')
      block.release()
      await pending
      expect(state.top.syncEnabled).toBe(false)
      await selection.triggerDeckBeatSync('top')
      expect(state.top.syncEnabled).toBe(true)
    }
  )

  it('换歌后立即重新点击 Sync，旧操作完成不能清掉新的请求', async () => {
    const { topSong, selection, state, activateBeatSync } = setup()
    topSong.value = song('old.mp3')
    const block = gate()
    activateBeatSync.mockImplementationOnce(async (deck, desired, isCurrent) => {
      await block.task
      if (isCurrent()) state[deck].syncEnabled = desired
    })
    const pending = selection.triggerDeckBeatSync('top')
    topSong.value = song('new.mp3')
    const latest = selection.triggerDeckBeatSync('top')
    block.release()
    await Promise.all([pending, latest])
    expect(state.top.syncEnabled).toBe(true)
  })

  it.each([2, 3])('已载入后快速点击 Sync %s 次，按最后一次操作生效', async (count) => {
    const { state, topSong, activateBeatSync, selection } = setup()
    topSong.value = song('track.wav')
    state.top.loaded = true
    const block = gate()
    activateBeatSync.mockImplementation(async (deck) => {
      const target = !state[deck].syncEnabled
      await block.task
      state[deck].syncEnabled = target
    })
    const pending = Array.from({ length: count }, () => selection.triggerDeckBeatSync('top'))
    expect(activateBeatSync).toHaveBeenCalledTimes(1)
    block.release()
    await Promise.all(pending)
    expect(state.top.syncEnabled).toBe(count === 3)
  })

  it('预选已发出，取消又重新开启时，同一轨不能并发执行三个开关操作', async () => {
    const { state, topSong, bottomSong, activateBeatSync, selection } = setup()
    const block = gate()
    activateBeatSync.mockImplementation(async (deck) => {
      const target = !state[deck].syncEnabled
      await block.task
      state[deck].syncEnabled = target
    })
    await selection.triggerDeckBeatSync('top')
    topSong.value = song('track.wav')
    bottomSong.value = song('other.wav')
    for (const deck of [state.top, state.bottom]) Object.assign(deck, { loaded: true, bpm: 128 })
    await nextTick()
    const off = selection.triggerDeckBeatSync('top')
    const on = selection.triggerDeckBeatSync('top')
    block.release()
    await Promise.all([off, on])
    await nextTick()
    expect(state.top.syncEnabled).toBe(true)
    expect(selection.pendingBeatSync.top).toBe(false)
    expect(activateBeatSync).toHaveBeenCalledTimes(1)
  })

  it('默认 Sync 已到达但画面提交未完成，点取消只关闭一次', async () => {
    const { state, topSong, bottomSong, activateBeatSync, selection } = setup()
    const visual = gate()
    const off = gate()
    activateBeatSync
      .mockImplementationOnce(async () => {
        state.top.syncEnabled = true
        await visual.task
      })
      .mockImplementation(async () => {
        await off.task
        state.top.syncEnabled = !state.top.syncEnabled
      })
    await selection.triggerDeckBeatSync('top')
    topSong.value = song('track.wav')
    bottomSong.value = song('other.wav')
    for (const deck of [state.top, state.bottom]) Object.assign(deck, { loaded: true, bpm: 128 })
    await nextTick()
    const cancel = selection.triggerDeckBeatSync('top')
    visual.release()
    await nextTick()
    await nextTick()
    off.release()
    await cancel
    await nextTick()
    expect(state.top.syncEnabled).toBe(false)
    expect(activateBeatSync).toHaveBeenCalledTimes(2)
  })

  it('preselects Beat Sync on both decks when entering dual mode', async () => {
    const { editMode, selection } = setup()

    editMode.value = false
    await nextTick()

    expect(selection.pendingBeatSync.top).toBe(true)
    expect(selection.pendingBeatSync.bottom).toBe(true)
  })

  it('preselects Beat Sync when mounted directly in dual mode', () => {
    const { selection } = setup(false)

    expect(selection.pendingBeatSync.top).toBe(true)
    expect(selection.pendingBeatSync.bottom).toBe(true)
  })

  it('skips decks that already have Beat Sync enabled', async () => {
    const { state, editMode, selection } = setup()
    state.top.syncEnabled = true

    editMode.value = false
    await nextTick()

    expect(selection.pendingBeatSync.top).toBe(false)
    expect(selection.pendingBeatSync.bottom).toBe(true)
  })

  it('enables Beat Sync on both decks once both tracks are loaded', async () => {
    const { state, topSong, bottomSong, editMode, activateBeatSync, selection } = setup()
    editMode.value = false
    await nextTick()

    topSong.value = song('top.mp3')
    bottomSong.value = song('bottom.mp3')
    state.top.loaded = true
    state.top.bpm = 128
    state.bottom.loaded = true
    state.bottom.bpm = 128
    await nextTick()

    await vi.waitFor(() => expect(activateBeatSync).toHaveBeenCalledTimes(2))
    expect(state.top.syncEnabled).toBe(true)
    expect(state.bottom.syncEnabled).toBe(true)
    expect(selection.pendingBeatSync.top).toBe(false)
    expect(selection.pendingBeatSync.bottom).toBe(false)
  })

  it('keeps Beat Sync off after the user turns it off manually', async () => {
    const { state, topSong, bottomSong, editMode, selection } = setup()
    editMode.value = false
    await nextTick()

    topSong.value = song('top.mp3')
    bottomSong.value = song('bottom.mp3')
    state.top.loaded = true
    state.top.bpm = 128
    state.bottom.loaded = true
    state.bottom.bpm = 128
    await nextTick()
    await vi.waitFor(() => expect(state.top.syncEnabled).toBe(true))

    await selection.triggerDeckBeatSync('top')
    await nextTick()

    expect(state.top.syncEnabled).toBe(false)
    expect(selection.pendingBeatSync.top).toBe(false)
  })
})
