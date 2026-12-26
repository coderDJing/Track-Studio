import path from 'node:path'
import type { WebContents } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  hasPendingExternalAudioFiles,
  markExternalOpenRendererNotReady,
  markExternalOpenRendererReady,
  queueExternalAudioFiles
} from './externalOpenQueue'

const { contents } = vi.hoisted(() => ({
  contents: { id: 7, send: vi.fn(), isDestroyed: () => false, isLoading: () => true }
}))
vi.mock('../store', () => ({ default: { settingConfig: { audioExt: ['.wav'] } } }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../window/mainWindow', () => ({
  default: { instance: { isDestroyed: () => false, webContents: contents } }
}))
afterEach(() => vi.useRealTimers())
beforeEach(() => {
  vi.useFakeTimers()
  markExternalOpenRendererNotReady()
  contents.send.mockReset()
})

it('delivers once after the main renderer subscribes, even while the document is loading', () => {
  const directory = path.resolve('another-instance')
  queueExternalAudioFiles(['sound.wav', 'sound.wav', '--flag=sound.wav'], directory)
  vi.runAllTimers()
  markExternalOpenRendererReady({ id: 8 } as WebContents)
  expect(contents.send).not.toHaveBeenCalled()
  markExternalOpenRendererReady()
  markExternalOpenRendererReady()
  expect(contents.send).toHaveBeenCalledExactlyOnceWith('external-open/imported', {
    paths: [path.join(directory, 'sound.wav')]
  })
})

it('retains a failed delivery until the next renderer is ready', () => {
  contents.send.mockImplementationOnce(() => {
    throw new Error('window closed')
  })
  markExternalOpenRendererReady()
  queueExternalAudioFiles(['one.wav'])
  vi.runAllTimers()
  expect(hasPendingExternalAudioFiles()).toBe(true)
  queueExternalAudioFiles(['one.wav', 'two.wav'])
  vi.runAllTimers()
  markExternalOpenRendererReady()
  expect(contents.send).toHaveBeenCalledTimes(2)
  expect(contents.send).toHaveBeenLastCalledWith('external-open/imported', {
    paths: [path.resolve('one.wav'), path.resolve('two.wav')]
  })
  expect(hasPendingExternalAudioFiles()).toBe(false)
})

it('keeps a Finder selection pending from the first event until the renderer receives it', () => {
  queueExternalAudioFiles(['unrelated.txt'])
  expect(hasPendingExternalAudioFiles()).toBe(false)
  queueExternalAudioFiles(['one.wav'])
  expect(hasPendingExternalAudioFiles()).toBe(true)
  queueExternalAudioFiles(['two.wav', 'one.wav'])
  vi.runAllTimers()
  expect(hasPendingExternalAudioFiles()).toBe(true)
  markExternalOpenRendererReady()
  expect(contents.send).toHaveBeenCalledExactlyOnceWith('external-open/imported', {
    paths: [path.resolve('one.wav'), path.resolve('two.wav')]
  })
  expect(hasPendingExternalAudioFiles()).toBe(false)
})

it('groups per-file OS notifications in arrival order and separates a later open', () => {
  markExternalOpenRendererReady()
  queueExternalAudioFiles(['a.wav'])
  vi.advanceTimersByTime(80)
  queueExternalAudioFiles(['b.wav', 'a.wav'])
  markExternalOpenRendererReady()
  expect(contents.send).not.toHaveBeenCalled()
  vi.runAllTimers()
  expect(contents.send).toHaveBeenCalledExactlyOnceWith('external-open/imported', {
    paths: [path.resolve('a.wav'), path.resolve('b.wav')]
  })
  queueExternalAudioFiles(['a.wav'])
  vi.runAllTimers()
  expect(contents.send).toHaveBeenCalledTimes(2)
  expect(contents.send).toHaveBeenLastCalledWith('external-open/imported', {
    paths: [path.resolve('a.wav')]
  })
})
