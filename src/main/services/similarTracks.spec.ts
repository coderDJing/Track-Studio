import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  search: vi.fn(),
  identify: vi.fn(),
  send: vi.fn(),
  dir: ''
}))

vi.mock('electron', () => ({
  app: { isReady: () => true, getPath: () => mocks.dir, getVersion: () => '1.0.0' }
}))
vi.mock('../window/mainWindow', () => ({
  default: {
    instance: {
      isDestroyed: () => false,
      webContents: { send: mocks.send, isDestroyed: () => false }
    }
  }
}))
vi.mock('./acoustId', () => ({
  hasEffectiveAcoustIdLookup: () => false,
  matchTrackWithAcoustId: mocks.identify
}))
vi.mock('./musicBrainz', () => ({ searchMusicBrainz: mocks.search }))
vi.mock('../fetchWithSystemProxy', () => ({ fetchWithSystemProxy: mocks.fetch }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))

let find: typeof import('./similarTracks').findSimilarTracksBatch
let cancel: typeof import('./similarTracks').cancelSimilarTracksBatch

beforeAll(async () => {
  mocks.dir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-similar-'))
  vi.stubEnv('FRKB_LASTFM_API_KEY', '')
  const service = await import('./similarTracks')
  find = service.findSimilarTracksBatch
  cancel = service.cancelSimilarTracksBatch
})

beforeEach(() => {
  vi.resetAllMocks()
  mocks.search.mockImplementation(async ({ title, artist }) => [
    { title: 'Different', artist: 'Different', recordingId: 'wrong' },
    { title, artist, recordingId: title }
  ])
})

afterAll(async () => {
  vi.unstubAllEnvs()
  await fs.rm(mocks.dir, { recursive: true, force: true })
})

const seed = (title: string) => ({
  title,
  artist: 'Artist',
  filePath: `/audio/${title}.wav`,
  seedKey: title
})
const requestedSeed = (url: string) => new URL(url).searchParams.get('recording_mbids')
const row = (title: string, id: string) => ({
  recording_name: title,
  artist_name: 'Artist',
  recording_mbid: id,
  score: 0.9
})

it('cancels only the requested job and returns its completed seeds', async () => {
  let entered!: () => void
  const running = new Promise<void>((resolve) => {
    entered = resolve
  })
  mocks.fetch.mockImplementation(async (url: string, init: RequestInit) => {
    const id = requestedSeed(url)
    if (id === 'interrupted') {
      return new Promise<Response>((_resolve, reject) => {
        const signal = init.signal!
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        entered()
      })
    }
    return Response.json([row(`Match for ${id}`, `match-${id}`)])
  })

  const first = find({
    progressId: 'first',
    seeds: [seed('finished'), seed('interrupted'), seed('unreached')]
  })
  await running
  const other = find({ progressId: 'other', seeds: [seed('unrelated')] })
  await expect(find({ progressId: 'first', seeds: [seed('duplicate')] })).rejects.toThrow(
    'SIMILAR_TRACKS_BATCH_RUNNING'
  )
  cancel('unknown')
  cancel('first')

  await expect(first).resolves.toMatchObject({
    canceled: true,
    processed: 1,
    total: 3,
    perSeed: [{ seedKey: 'finished', tracks: [{ title: 'Match for finished' }] }]
  })
  await expect(other).resolves.toMatchObject({
    canceled: false,
    processed: 1,
    perSeed: [{ seedKey: 'unrelated', tracks: [{ title: 'Match for unrelated' }] }]
  })
  expect(mocks.fetch.mock.calls.map(([url]) => requestedSeed(url))).toEqual([
    'finished',
    'interrupted',
    'unrelated'
  ])
  expect(mocks.send).toHaveBeenCalledWith('progressSet', { id: 'first', dismiss: true })
  expect(mocks.send).toHaveBeenCalledWith('progressSet', { id: 'other', dismiss: true })
  expect(mocks.identify).not.toHaveBeenCalled()
})

it('reports malformed provider payloads and retries rather than caching a misleading empty result', async () => {
  mocks.fetch
    .mockResolvedValueOnce(Response.json({ error: 'broken' }))
    .mockResolvedValueOnce(
      Response.json([row('Retry', 'Retry'), row('Actual suggestion', 'recommendation')])
    )
  const request = { progressId: 'retry', seeds: [seed('Retry')] }
  const failed = await find(request)
  expect(failed.perSeed[0].providerStatus).toContainEqual(
    expect.objectContaining({
      source: 'listenbrainz',
      status: 'error',
      message: 'SIMILAR_TRACKS_INVALID_PROVIDER_RESPONSE'
    })
  )
  const retried = await find(request)
  expect(retried.perSeed[0].tracks).toMatchObject([{ title: 'Actual suggestion' }])
  expect(mocks.fetch).toHaveBeenCalledTimes(2)
})

it('persists concurrent blocks and leaves the current block list intact after a failed write', async () => {
  const { blockSimilarTrackRecommendation, getSimilarTrackBlockedRecommendationKeys } =
    await import('./similarTrackBlockStore')
  await Promise.all([
    blockSimilarTrackRecommendation({ title: 'One', artist: 'Artist' }),
    blockSimilarTrackRecommendation({ title: 'Two', artist: 'Artist' })
  ])
  const file = path.join(mocks.dir, 'similarTracksBlockedRecommendations.json')
  const persisted = await fs.readFile(file, 'utf8')
  expect(persisted).toContain('text:artist:one')
  expect(persisted).toContain('text:artist:two')
  const rename = vi.spyOn(fs, 'rename').mockRejectedValueOnce(new Error('disk failure'))
  try {
    await expect(
      blockSimilarTrackRecommendation({ title: 'Three', artist: 'Artist' })
    ).rejects.toThrow('disk failure')
    expect(await fs.readFile(file, 'utf8')).toEqual(persisted)
    expect(await getSimilarTrackBlockedRecommendationKeys()).toEqual([
      'text:artist:one',
      'text:artist:two'
    ])
  } finally {
    rename.mockRestore()
  }
})

it('keeps a successful source when Last.fm returns a provider error with HTTP 200', async () => {
  vi.stubEnv('FRKB_LASTFM_API_KEY', 'test-key')
  vi.resetModules()
  const { findSimilarTracksBatch } = await import('./similarTracks')
  mocks.fetch.mockImplementation(async (url: string) => {
    if (new URL(url).hostname === 'ws.audioscrobbler.com') {
      return Response.json({ error: 7, message: 'Provider rejected the request' })
    }
    return Response.json([row('ListenBrainz result', 'valid-match')])
  })

  const result = await findSimilarTracksBatch({
    progressId: 'provider-status',
    seeds: [seed('status')]
  })
  expect(result.perSeed[0]).toMatchObject({
    tracks: [{ title: 'ListenBrainz result' }],
    providerStatus: [
      { source: 'listenbrainz', status: 'ok', count: 1 },
      { source: 'lastfm', status: 'error', message: 'LASTFM_7' }
    ]
  })
})
