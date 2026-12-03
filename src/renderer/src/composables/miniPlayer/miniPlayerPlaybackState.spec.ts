import { expect, it } from 'vitest'
import type { MiniPlayerHostState } from '@shared/miniPlayerWindow'
import { createMiniPlayerPlaybackState } from './miniPlayerPlaybackState'

const snapshot = (
  streamId: string,
  playbackTarget: string,
  sequence: number
): MiniPlayerHostState => ({
  streamId,
  playbackTarget,
  sequence,
  song: null,
  playingSongListUUID: 'test',
  isPlaying: false,
  currentSeconds: 12,
  durationSeconds: 80,
  volume: 0.4,
  waveformMode: 'half',
  compactVisualWaveform: null,
  pioneerPreviewWaveform: null,
  playbackRange: {
    visible: false,
    locked: false,
    startPercent: 0,
    endPercent: 100,
    lockedRanges: []
  },
  canDeleteAllAbove: false,
  deleteAllAboveCount: 0,
  aboveRevision: '',
  taskProgress: { visible: false, percent: 0 }
})

it('rejects late progress from the previous track and older progress for the active track', () => {
  const receiver = createMiniPlayerPlaybackState()
  const next = receiver.receiveHostState(null, snapshot('host', 'next', 3))!
  expect(receiver.receivePlayhead(next, snapshot('host', 'previous', 4))).toBeNull()
  expect(receiver.receivePlayhead(next, snapshot('host', 'next', 2))).toBeNull()
  expect(receiver.receiveHostState(next, snapshot('host', 'previous', 2))).toBeNull()
  expect(
    receiver.receivePlayhead(next, {
      ...snapshot('host', 'next', 5),
      currentSeconds: 22,
      volumeCommandId: 3,
      volume: 0.75
    })
  ).toMatchObject({ currentSeconds: 22, isPlaying: false, volumeCommandId: 3, volume: 0.75 })
})

it('accepts a new host after reload without accepting updates from the detached host', () => {
  const receiver = createMiniPlayerPlaybackState()
  const previous = receiver.receiveHostState(null, snapshot('old', 'song', 200))!
  const next = receiver.receiveHostState(previous, snapshot('new', 'song', 1))!
  expect(next.sequence).toBe(1)
  expect(receiver.receiveHostState(next, snapshot('old', 'song', 201))).toBeNull()
  expect(receiver.receivePlayhead(next, snapshot('old', 'song', 202))).toBeNull()
})
