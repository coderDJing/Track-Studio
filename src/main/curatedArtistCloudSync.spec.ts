// Run: pnpm exec vitest run src/main/curatedArtistCloudSync.spec.ts
import { beforeEach, expect, it, vi } from 'vitest'
import { syncCuratedArtistCloudSnapshot } from './curatedArtistCloudSync'

const { snapshot, replace } = vi.hoisted(() => ({ snapshot: vi.fn(), replace: vi.fn() }))
vi.mock('./curatedArtistLibrary', () => ({
  getCuratedArtistLibrarySnapshot: snapshot,
  replaceCuratedArtistLibrary: replace
}))
const fingerprint = 'a'.repeat(64)
const artist = { name: 'Local Artist', fingerprints: [fingerprint], count: 1 }
const local = { hash: 'local', count: 1, items: [artist] }

beforeEach(() => {
  vi.resetAllMocks()
  snapshot.mockReturnValue(local)
})

const sync = (json: unknown) =>
  syncCuratedArtistCloudSnapshot({
    config: { baseUrl: 'https://sync.test', apiSecretKey: '', userKey: 'test' },
    limitedFetch: async () => Response.json(json)
  })

it.each([
  undefined,
  { items: [] },
  { items: [null] },
  { items: [{ ...artist, fingerprints: [] }] },
  { items: [artist, artist] }
])('keeps local artists when the server sends invalid data %j', async (mergedSnapshot) => {
  await expect(sync({ success: true, mergedSnapshot })).rejects.toMatchObject({
    response: { error: 'INVALID_CURATED_ARTIST_SNAPSHOT' }
  })
  expect(replace).not.toHaveBeenCalled()
})

it('keeps a local edit made while the cloud request was running', async () => {
  snapshot.mockReturnValueOnce(local).mockReturnValueOnce({ ...local, hash: 'changed' })
  await expect(sync({ success: true, mergedSnapshot: { items: [artist] } })).rejects.toMatchObject({
    response: { error: 'CURATED_ARTIST_LOCAL_CHANGED' }
  })
  expect(replace).not.toHaveBeenCalled()
})

it('applies a complete additive snapshot once it has been validated', async () => {
  const items = [artist, { name: 'Remote Artist', count: 1, fingerprints: [] }]
  await sync({ success: true, mergedSnapshot: { items } })
  expect(replace).toHaveBeenCalledExactlyOnceWith(items)
})
