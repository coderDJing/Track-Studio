import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

let userDataDir = ''

vi.mock('electron', () => ({
  app: {
    isReady: () => true,
    whenReady: () => Promise.resolve(),
    getPath: () => userDataDir
  }
}))

describe('similarTrackBlockStore', () => {
  beforeAll(async () => {
    userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-similar-block-'))
  })

  afterAll(async () => {
    if (userDataDir) {
      await fs.rm(userDataDir, { recursive: true, force: true })
    }
  })

  it('blocks and unblocks recommendations persistently', async () => {
    const store = await import('./similarTrackBlockStore')
    const blocked = await store.blockSimilarTrackRecommendation({
      title: 'Solar Echo',
      artist: 'Nova Pulse',
      recordingMbid: 'mbid-1234',
      sources: ['listenbrainz']
    })
    expect(blocked.keys.length).toBeGreaterThan(0)
    expect(await store.getSimilarTrackBlockedRecommendationKeys()).toEqual(
      expect.arrayContaining(blocked.keys)
    )

    const unblocked = await store.unblockSimilarTrackRecommendation({
      title: 'Solar Echo',
      artist: 'Nova Pulse',
      keys: blocked.keys
    })
    expect(unblocked.removedKeys).toEqual(expect.arrayContaining(blocked.keys))
    expect(await store.getSimilarTrackBlockedRecommendationKeys()).toEqual([])
  })
})
