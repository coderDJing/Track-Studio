// Run: pnpm exec vitest run src/renderer/src/utils/icloudLibraryExportGroups.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import { copyIcloudSongGroupsToCloud, icloudTransfer } from './icloudLibrary'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('re-authorizes a fresh destination token for each source playlist group while tracking combined progress', async () => {
  const invoke = vi.fn(async (channel: string, payload?: unknown) => {
    if (channel === 'icloud:authorize-destination') {
      return { ok: true, value: { token: 'token-2', rootToken: 'root-1', directory: 'Sets' } }
    }
    if (channel === 'icloud:copy') {
      const req = payload as { paths: string[] }
      return {
        ok: true,
        value: req.paths.map((source) => ({ source, status: 'copied' as const }))
      }
    }
    throw new Error(`Unexpected channel: ${channel}`)
  })
  const on = vi.fn()
  vi.stubGlobal('window', {
    electron: { ipcRenderer: { invoke, on } }
  })

  const results = await copyIcloudSongGroupsToCloud(
    [
      { localPlaylistUuid: 'list-a', paths: ['/lib/a/1.wav'] },
      { localPlaylistUuid: 'list-b', paths: ['/lib/b/2.wav', '/lib/b/3.wav'] }
    ],
    'root-1',
    'Sets',
    'token-1'
  )

  expect(results).toEqual([
    { source: '/lib/a/1.wav', status: 'copied' },
    { source: '/lib/b/2.wav', status: 'copied' },
    { source: '/lib/b/3.wav', status: 'copied' }
  ])
  expect(invoke.mock.calls).toEqual([
    [
      'icloud:copy',
      expect.objectContaining({
        direction: 'to-cloud',
        localPlaylistUuid: 'list-a',
        paths: ['/lib/a/1.wav'],
        cloudDirectory: 'Sets',
        destinationToken: 'token-1',
        rootToken: 'root-1'
      })
    ],
    ['icloud:authorize-destination', 'Sets', 'root-1'],
    [
      'icloud:copy',
      expect.objectContaining({
        direction: 'to-cloud',
        localPlaylistUuid: 'list-b',
        paths: ['/lib/b/2.wav', '/lib/b/3.wav'],
        cloudDirectory: 'Sets',
        destinationToken: 'token-2',
        rootToken: 'root-1'
      })
    ]
  ])
  expect(icloudTransfer.busy).toBe(false)
  expect(icloudTransfer.error).toBe('')
  expect(icloudTransfer.progress).toEqual({
    done: 3,
    total: 3,
    current: '/lib/b/3.wav'
  })
})
