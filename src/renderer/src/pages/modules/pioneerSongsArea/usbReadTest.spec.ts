// pnpm exec vitest run src/renderer/src/pages/modules/pioneerSongsArea/usbReadTest.spec.ts
import { afterEach, it, expect, vi } from 'vitest'
import { startUsbReadTest, stopUsbReadTest, usbReadReport } from './usbReadTest'
const source = {
  rootPath: '/USB',
  usbUuid: 'identity',
  libraryType: 'deviceLibrary' as const,
  playlistId: 42
}
afterEach(() => {
  stopUsbReadTest()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
it('counts a single recovery after repeated failures and stops at two minutes', async () => {
  vi.useFakeTimers()
  const invoke = vi
    .fn()
    .mockRejectedValueOnce(new Error())
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ ms: 500 })
    .mockResolvedValue({ ms: 5 })
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  startUsbReadTest(source, ['a', 'a', 'b'])
  await vi.advanceTimersByTimeAsync(121000)
  expect(invoke).toHaveBeenCalledTimes(120)
  expect(invoke.mock.calls[1][2]).toBe('b')
  expect(usbReadReport.value).toMatchObject({
    running: false,
    count: 118,
    seconds: 120,
    slow: 1,
    failures: 2,
    recovered: 1,
    worst: 500
  })
})
it('does not overlap stalled reads and ignores completion after stopping', async () => {
  vi.useFakeTimers()
  let resolve!: (value: { ms: number }) => void
  const invoke = vi.fn(
    () =>
      new Promise<{ ms: number }>((r) => {
        resolve = r
      })
  )
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  startUsbReadTest(source, ['a'])
  await vi.advanceTimersByTimeAsync(7000)
  expect(invoke).toHaveBeenCalledOnce()
  stopUsbReadTest()
  resolve({ ms: 7000 })
  await vi.advanceTimersByTimeAsync(2000)
  expect(usbReadReport.value).toMatchObject({ running: false, count: 0, seconds: 7 })
})
