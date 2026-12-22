// Run: pnpm exec vitest run src/main/ipc/senderLifecycle.spec.ts
import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { onSenderDestroyed } from './senderLifecycle'
import { log } from '../log'

vi.mock('../log', () => ({ log: { error: vi.fn() } }))

const createSender = () =>
  Object.assign(new EventEmitter(), { isDestroyed: () => false }) as unknown as Electron.WebContents

it('shares one listener across concurrent jobs, detaches completed jobs and isolates windows', () => {
  const sender = createSender()
  const other = createSender()
  const jobs = Array.from({ length: 20 }, () => vi.fn())
  const detach = jobs.map((job) => onSenderDestroyed(sender, job))
  const cancelOther = vi.fn()
  const finishOther = onSenderDestroyed(other, cancelOther)
  expect(sender.listenerCount('destroyed')).toBe(1)
  detach[0]()
  sender.emit('destroyed')
  expect(sender.listenerCount('destroyed')).toBe(0)
  expect(jobs[0]).not.toHaveBeenCalled()
  for (const job of jobs.slice(1)) expect(job).toHaveBeenCalledOnce()
  for (const finish of detach) finish()
  expect(cancelOther).not.toHaveBeenCalled()
  finishOther()
  expect(other.listenerCount('destroyed')).toBe(0)
})

it('continues cancellation after a cleanup error and handles a sender already destroyed', () => {
  const sender = createSender()
  onSenderDestroyed(sender, () => {
    throw new Error('cleanup')
  })
  const stop = vi.fn()
  onSenderDestroyed(sender, stop)
  sender.emit('destroyed')
  expect(log.error).toHaveBeenCalledOnce()
  expect(stop).toHaveBeenCalledOnce()
  sender.isDestroyed = () => true
  onSenderDestroyed(sender, stop)
  expect(stop).toHaveBeenCalledTimes(2)
  expect(sender.listenerCount('destroyed')).toBe(0)
})
