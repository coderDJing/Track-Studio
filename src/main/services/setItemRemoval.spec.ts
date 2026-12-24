// Run: pnpm exec vitest run src/main/services/setItemRemoval.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import { removeSetItemsInBackground } from './setItemRemoval'

const mocks = vi.hoisted(() => ({
  store: { databaseDir: 'library-a' },
  run: vi.fn(),
  idle: vi.fn()
}))
vi.mock('../store', () => ({ default: mocks.store }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('./libraryCacheIoWorker', () => ({ runLibraryCacheIoTask: mocks.run }))
vi.mock('./playbackForegroundActivity', () => ({ waitForPlaybackForegroundIdle: mocks.idle }))

afterEach(() => {
  mocks.store.databaseDir = 'library-a'
  vi.resetAllMocks()
})

it('returns after the database commit, combines pending files and rechecks references at move time', async () => {
  let idle!: () => void
  mocks.idle.mockReturnValue(
    new Promise<void>((resolve) => {
      idle = resolve
    })
  )
  mocks.run
    .mockResolvedValueOnce(['custody-a', 'original'])
    .mockResolvedValueOnce(['custody-b'])
    .mockResolvedValueOnce(['custody-a', 'custody-b'])
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false)
  const moved: string[] = []
  const remove = (id: string) =>
    removeSetItemsInBackground(
      [id],
      (file) => file.startsWith('custody'),
      async (files, _root, protects) => {
        for (const file of files) if (!(await protects(file))) moved.push(file)
      }
    )
  expect(await remove('a')).toBe(2)
  expect(await remove('b')).toBe(1)
  expect(mocks.run).toHaveBeenCalledTimes(2)
  expect(moved).toEqual([])
  idle()
  await vi.waitFor(() => expect(moved).toEqual(['custody-b']))
  expect(mocks.run).toHaveBeenCalledWith('library-a', 'find-orphaned-set-files', [
    'custody-a',
    'custody-b'
  ])
})

it('never recycles a file when the active library changed during reference checks', async () => {
  const recycle = vi.fn()
  mocks.run.mockResolvedValueOnce(['custody-a']).mockImplementationOnce(() => {
    mocks.store.databaseDir = 'library-b'
    return ['custody-a']
  })
  await removeSetItemsInBackground(['a'], () => true, recycle)
  await vi.waitFor(() => expect(mocks.run).toHaveBeenCalledTimes(2))
  expect(recycle).not.toHaveBeenCalled()
})

it('leaves files alone on write failure', async () => {
  const recycle = vi.fn()
  mocks.run.mockRejectedValueOnce(new Error('write failed'))
  await expect(removeSetItemsInBackground(['a'], () => true, recycle)).rejects.toThrow(
    'write failed'
  )
  expect(mocks.idle).not.toHaveBeenCalled()
  expect(recycle).not.toHaveBeenCalled()
})
