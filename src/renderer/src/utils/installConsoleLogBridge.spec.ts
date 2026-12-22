// Run: pnpm exec vitest run src/renderer/src/utils/installConsoleLogBridge.spec.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installConsoleLogBridge } from './installConsoleLogBridge'

const send = vi.fn()
const original = vi.fn()
let target: EventTarget
const dispatch = (type: string, fields: Record<string, unknown>, cancelled = false) => {
  const event = Object.assign(new Event(type, { cancelable: true }), fields)
  if (cancelled) event.preventDefault()
  target.dispatchEvent(event)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  target = new EventTarget()
  vi.stubGlobal('window', Object.assign(target, { electron: { ipcRenderer: { send } } }))
  vi.stubGlobal('console', { ...console, error: original })
  installConsoleLogBridge('test')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('reports uncaught JS errors and unhandled promises through the existing outputLog channel', () => {
  installConsoleLogBridge('test')
  dispatch('error', { error: new TypeError('invalid frame') })
  dispatch('unhandledrejection', { reason: new Error('unexpected decoder error') })
  expect(send).toHaveBeenCalledTimes(2)
  expect(send).toHaveBeenNthCalledWith(
    1,
    'outputLog',
    expect.objectContaining({
      scope: 'test',
      level: 'error',
      message: expect.stringContaining('[window.error] TypeError invalid frame')
    })
  )
  expect(send).toHaveBeenNthCalledWith(
    2,
    'outputLog',
    expect.objectContaining({
      message: expect.stringContaining('[unhandledrejection] Error unexpected decoder error')
    })
  )
})

it('keeps resource events, cancellation, handled rejections and routine console output quiet', () => {
  dispatch('error', {})
  dispatch('unhandledrejection', { reason: new DOMException('cancelled', 'AbortError') })
  dispatch('unhandledrejection', { reason: new Error('handled') }, true)
  expect(send).not.toHaveBeenCalled()
  console.error('Vue error')
  expect(original).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledOnce()
})

it('limits identical events without hiding a different error and avoids copying sensitive payloads', () => {
  const reason = new Error('Authorization: Bearer private-fixture')
  for (let i = 0; i < 250; i++) dispatch('unhandledrejection', { reason })
  dispatch('unhandledrejection', { reason: { userKey: 'private-fixture' } })
  expect(send).toHaveBeenCalledTimes(2)
  vi.advanceTimersByTime(60_000)
  dispatch('unhandledrejection', { reason })
  expect(send).toHaveBeenCalledTimes(3)
  expect(JSON.stringify(send.mock.calls)).not.toContain('private-fixture')
})

it('does not reenter console.error if the window has lost IPC', () => {
  send.mockImplementationOnce(() => {
    throw new Error('closed')
  })
  dispatch('error', { message: 'failure' })
  expect(send).toHaveBeenCalledOnce()
  expect(original).not.toHaveBeenCalled()
})
