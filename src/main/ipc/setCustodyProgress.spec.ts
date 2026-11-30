import { describe, expect, it, vi } from 'vitest'
import { withSetCustodyProgress } from './setCustodyProgress'

describe('SET custody progress', () => {
  it('updates the same bottom task through preparation, copies and saving', async () => {
    const sender = { send: vi.fn(), isDestroyed: () => false }
    const result = await withSetCustodyProgress(
      sender,
      async (update) => {
        update({ phase: 'copying', done: 1, total: 2 })
        update({ phase: 'saving' })
        expect(sender.send).toHaveBeenCalledTimes(3)
        return 'imported'
      },
      'pioneer.historyImportPreparing'
    )
    expect(result).toBe('imported')
    const id = sender.send.mock.calls[0][1].id
    expect(id).toMatch(/^import_/)
    expect(sender.send.mock.calls).toEqual([
      [
        'progressSet',
        { id, titleKey: 'pioneer.historyImportPreparing', isInitial: true, noProgress: true }
      ],
      [
        'progressSet',
        { id, titleKey: 'tracks.copyingTracks', now: 1, total: 2, noProgress: false }
      ],
      [
        'progressSet',
        { id, titleKey: 'library.savingSetPlaylist', isInitial: true, noProgress: true }
      ],
      ['progressSet', { id, dismiss: true }]
    ])
  })

  it('dismisses the active task when copying fails', async () => {
    const sender = { send: vi.fn(), isDestroyed: () => false }
    await expect(
      withSetCustodyProgress(sender, async (update) => {
        update({ phase: 'copying', done: 0, total: 2 })
        throw new Error('USB disconnected')
      })
    ).rejects.toThrow('USB disconnected')
    expect(sender.send).toHaveBeenLastCalledWith('progressSet', {
      id: sender.send.mock.calls[0][1].id,
      dismiss: true
    })
  })
})
