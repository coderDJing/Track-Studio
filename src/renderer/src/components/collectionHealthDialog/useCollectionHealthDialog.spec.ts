import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type {
  CollectionHealthAlbumGroup,
  CollectionHealthCheckResult,
  CollectionHealthSnapshot
} from '@shared/collectionHealth'
import { useCollectionHealthDialog } from './useCollectionHealthDialog'

const hooks = vi.hoisted(() => ({
  mount: [] as Array<() => void>,
  unmount: [] as Array<() => void>,
  confirm: vi.fn()
}))
vi.mock('vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue')>()),
  onMounted: (callback: () => void) => hooks.mount.push(callback),
  onUnmounted: (callback: () => void) => hooks.unmount.push(callback)
}))
vi.mock('@renderer/stores/runtime', () => ({ useRuntimeStore: () => ({ isProgressing: false }) }))
vi.mock('@renderer/utils/translate', () => ({
  t: (key: string) => key,
  toLibraryDisplayName: (value: string) => value
}))
vi.mock('@renderer/components/confirmDialog', () => ({ default: hooks.confirm }))
vi.mock('@renderer/components/editMetadataDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/utils/acoustid', () => ({
  fetchAcoustIdKeyStatus: async () => ({ hasAppKey: true, hasUserKey: true })
}))
vi.mock('./useDuplicateCueReview', () => ({ useDuplicateCueReview: () => ({}) }))

const check: CollectionHealthCheckResult = {
  status: 'ready',
  hitCount: 0,
  ignoredCount: 0,
  done: 0,
  total: 0,
  trackHits: [],
  ignoredTracks: [],
  albumGroups: [],
  duplicateGroups: []
}
const proposal = {
  listRoot: '/music',
  filePath: '/music/song.mp3',
  absolutePath: '/music/song.mp3',
  displayName: 'Song',
  artist: 'Artist',
  method: 'search' as const,
  releaseTitle: '',
  coverDataUrl: 'data:image/png;base64,YQ==',
  sourceRevision: { size: 100, mtimeMs: 1000, ctimeMs: 1000, dev: 1, ino: 1 }
}
const snapshot = (
  clientToken: string,
  requestId: number,
  revision: number
): CollectionHealthSnapshot => ({
  clientToken,
  requestId,
  revision,
  libraryName: 'CuratedLibrary',
  lowBitrateThresholdKbps: 192,
  scannedAtMs: 10,
  checks: {
    lowBitrate: check,
    corrupt: check,
    noCover: check,
    albumTags: check,
    incompleteAlbums: check,
    genreTags: check,
    duplicates: check
  }
})

beforeEach(() => hooks.confirm.mockResolvedValue('confirm'))
afterEach(() => {
  hooks.mount.length = 0
  for (const unmount of hooks.unmount.splice(0)) unmount()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

function setup(invoke: ReturnType<typeof vi.fn>) {
  const on = vi.fn()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke, on, removeListener: vi.fn() } } })
  const model = useCollectionHealthDialog({ libraryName: 'CuratedLibrary' })
  for (const mount of hooks.mount.splice(0)) mount()
  const notify = on.mock.calls.find(
    ([channel]) => channel === 'collection-health:snapshot-updated'
  )![1]
  return { model, notify: (value: CollectionHealthSnapshot) => notify({}, value) }
}

it('keeps the newest update for the dialog scan and stops its pending token on close', async () => {
  const pending: Array<{ token: string; finish: (value: CollectionHealthSnapshot) => void }> = []
  const invoke = vi.fn(async (channel: string, payload: { clientToken: string }) => {
    if (channel !== 'collection-health:start') return true
    return new Promise<CollectionHealthSnapshot>((finish) =>
      pending.push({ token: payload.clientToken, finish })
    )
  })
  const { model, notify } = setup(invoke)
  const next = model.startScan()
  const [first, second] = pending
  notify(snapshot(first.token, 1, 4))
  expect(model.snapshot.value).toBeNull()
  expect(model.loading.value).toBe(true)
  notify(snapshot(second.token, 2, 3))
  second.finish(snapshot(second.token, 2, 2))
  await next
  first.finish(snapshot(first.token, 1, 5))
  await Promise.resolve()
  expect(model.snapshot.value?.revision).toBe(3)
  expect(model.requestId.value).toBe(2)
  for (const unmount of hooks.unmount.splice(0)) unmount()
  expect(invoke).toHaveBeenLastCalledWith('collection-health:stop', { clientToken: second.token })
})

it('keeps a cover proposal when ignoring that track fails', async () => {
  const invoke = vi.fn(async (channel: string, payload: { clientToken: string }) =>
    channel === 'collection-health:start' ? snapshot(payload.clientToken, 2, 1) : null
  )
  const { model } = setup(invoke)
  await vi.waitFor(() => expect(model.requestId.value).toBe(2))
  model.coverPreview.value = {
    proposals: [proposal],
    misses: [],
    cancelled: false,
    unmatched: 0,
    failed: 0,
    skippedWav: 0,
    acoustIdStatus: 'ready'
  }
  await model.ignoreCoverProposal(proposal)
  expect(model.coverPreview.value?.proposals).toEqual([proposal])
  expect(hooks.confirm).toHaveBeenCalledWith(
    expect.objectContaining({ content: ['collectionHealth.ignoreFailed'] })
  )
})

it('keeps earlier undo receipts when a partially written review is retried', async () => {
  const second = { ...proposal, filePath: '/music/second.mp3', absolutePath: '/music/second.mp3' }
  const firstReceipt = {
    listRoot: proposal.listRoot,
    filePath: proposal.filePath,
    coverDigest: 'first'
  }
  const secondReceipt = {
    listRoot: second.listRoot,
    filePath: second.filePath,
    coverDigest: 'second'
  }
  let scan: CollectionHealthSnapshot
  let applying = 0
  const invoke = vi.fn(async (channel: string, payload: { clientToken: string }) => {
    if (channel === 'collection-health:start') {
      scan = snapshot(payload.clientToken, 2, 1)
      return scan
    }
    if (channel === 'collection-health:apply-covers') {
      applying++
      const receipt = applying === 1 ? firstReceipt : secondReceipt
      return {
        snapshot: scan,
        applied: [receipt],
        coverUndo: [receipt],
        failed: applying === 1 ? [{ filePath: second.filePath, error: 'METADATA_WRITE_BUSY' }] : []
      }
    }
    return null
  })
  const { model } = setup(invoke)
  await vi.waitFor(() => expect(model.requestId.value).toBe(2))
  model.coverPreview.value = {
    proposals: [proposal, second],
    misses: [],
    cancelled: false,
    unmatched: 0,
    failed: 0,
    skippedWav: 0,
    acoustIdStatus: 'ready'
  }
  await model.applyCoverProposals([proposal, second])
  expect(model.coverPreview.value?.proposals).toEqual([second])
  await model.applyCoverProposals([second])
  expect(model.coverPreview.value).toBeNull()
  expect(model.coverUndo.value).toEqual([firstReceipt, secondReceipt])
})

it('submits the displayed album review once and separates disk errors from cache warnings', async () => {
  let scan: CollectionHealthSnapshot
  const invoke = vi.fn(async (channel: string, payload: { clientToken: string }) => {
    if (channel === 'collection-health:start') {
      scan = snapshot(payload.clientToken, 2, 1)
      return scan
    }
    if (channel === 'collection-health:unify-album') {
      return {
        snapshot: scan,
        updates: [{ song: { filePath: '/music/one.flac', album: 'Mix' } }],
        failed: [{ filePath: '/music/two.flac', error: 'REVIEW_CHANGED' }],
        libraryUpdateFailed: ['/music/one.flac']
      }
    }
    return null
  })
  const { model } = setup(invoke)
  await vi.waitFor(() => expect(model.requestId.value).toBe(2))
  let confirmReview!: (answer: string) => void
  hooks.confirm.mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        confirmReview = resolve
      })
  )
  const group: CollectionHealthAlbumGroup = {
    kind: 'albumGroup',
    groupKey: 'mix',
    displayName: 'Mix',
    trackCount: 3,
    variants: [' Mix ', 'Mix', 'mix'].map((album, index) => ({
      album,
      count: 1,
      artists: [],
      tracks: [
        {
          kind: 'track',
          listRoot: '/music',
          filePath: '/music/' + ['one', 'clean', 'two'][index] + '.flac',
          fileName: album,
          songListName: '',
          songListPath: '',
          songListUuid: ''
        }
      ]
    }))
  }
  const pending = model.unifyAlbum(group, group.variants[0])
  await model.unifyAlbum(group, group.variants[1])
  expect(hooks.confirm).toHaveBeenCalledTimes(1)
  confirmReview('confirm')
  await pending
  expect(invoke).toHaveBeenCalledWith('collection-health:unify-album', {
    requestId: 2,
    groupKey: 'mix',
    album: ' Mix ',
    tracks: [
      { listRoot: '/music', filePath: '/music/one.flac', expectedAlbum: ' Mix ' },
      { listRoot: '/music', filePath: '/music/two.flac', expectedAlbum: 'mix' }
    ]
  })
  expect(hooks.confirm).toHaveBeenLastCalledWith(
    expect.objectContaining({
      title: 'collectionHealth.tagWriteResult',
      content: [
        'collectionHealth.album.unifyFailed',
        '/music/two.flac · collectionHealth.tagChanged',
        'collectionHealth.tagCacheFailed',
        '/music/one.flac'
      ]
    })
  )
  expect(model.actionBusy.value).toBe(false)
})

it('shows the corrupt check for libraries with local files', () => {
  const invoke = vi.fn(async () => null)
  const { model: curated } = setup(invoke)
  expect(curated.enabledChecks.value).toEqual([
    'lowBitrate',
    'corrupt',
    'noCover',
    'albumTags',
    'incompleteAlbums',
    'genreTags',
    'duplicates'
  ])
  const filter = useCollectionHealthDialog({ libraryName: 'FilterLibrary' })
  expect(filter.enabledChecks.value).toEqual(['lowBitrate', 'corrupt', 'genreTags', 'duplicates'])
  const setLibrary = useCollectionHealthDialog({ libraryName: 'SetLibrary' })
  expect(setLibrary.enabledChecks.value).toEqual(['lowBitrate', 'corrupt', 'duplicates'])
})
