import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  readTrackMetadata: vi.fn(),
  updateTrackMetadata: vi.fn(),
  searchMusicBrainz: vi.fn(),
  fetchMusicBrainzSuggestion: vi.fn(),
  matchTrackWithAcoustId: vi.fn(),
  searchDiscogs: vi.fn(),
  fetchDiscogsSuggestion: vi.fn(),
  getAcoustIdKeyStatus: vi.fn(),
  getDiscogsTokenStatus: vi.fn()
}))

vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../window/mainWindow', () => ({ default: { instance: null } }))
vi.mock('../store', () => ({ default: { settingConfig: { autoFillSkipCompleted: false } } }))
vi.mock('../libraryCacheDb', () => ({}))
vi.mock('./cacheMaintenance', () => ({ findSongListRoot: vi.fn(async () => null) }))
vi.mock('./metadataEditor', () => ({
  readTrackMetadata: mocks.readTrackMetadata,
  updateTrackMetadata: mocks.updateTrackMetadata
}))
vi.mock('./acoustId', () => ({
  getAcoustIdKeyStatus: mocks.getAcoustIdKeyStatus,
  matchTrackWithAcoustId: mocks.matchTrackWithAcoustId,
  cancelAcoustIdRequests: vi.fn()
}))
vi.mock('./musicBrainz', () => ({
  searchMusicBrainz: mocks.searchMusicBrainz,
  fetchMusicBrainzSuggestion: mocks.fetchMusicBrainzSuggestion,
  cancelMusicBrainzRequests: vi.fn()
}))
vi.mock('./discogs', () => ({
  searchDiscogs: mocks.searchDiscogs,
  fetchDiscogsSuggestion: mocks.fetchDiscogsSuggestion,
  cancelDiscogsRequests: vi.fn(),
  getDiscogsTokenStatus: mocks.getDiscogsTokenStatus
}))

import { autoFillTrackMetadata } from './metadataAutoFill'

let dir = ''

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'frkb-filename-meta-'))
  mocks.readTrackMetadata.mockReset()
  mocks.updateTrackMetadata.mockReset()
  mocks.searchMusicBrainz.mockReset()
  mocks.fetchMusicBrainzSuggestion.mockReset()
  mocks.matchTrackWithAcoustId.mockReset()
  mocks.searchDiscogs.mockReset()
  mocks.fetchDiscogsSuggestion.mockReset()
  mocks.getAcoustIdKeyStatus.mockReset()
  mocks.getDiscogsTokenStatus.mockReset()
  mocks.getAcoustIdKeyStatus.mockReturnValue({ hasEffectiveKey: false, hasAppKey: false })
  mocks.getDiscogsTokenStatus.mockReturnValue({ hasToken: false })
  mocks.searchMusicBrainz.mockResolvedValue([])
  mocks.searchDiscogs.mockResolvedValue([])
  mocks.updateTrackMetadata.mockResolvedValue({ songInfo: { filePath: '' } })
})

afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
})

async function track(name: string, tags: Record<string, unknown> = {}) {
  const filePath = path.join(dir, name)
  await writeFile(filePath, 'placeholder')
  const dot = name.lastIndexOf('.')
  mocks.readTrackMetadata.mockResolvedValue({
    filePath,
    fileName: name.slice(0, dot),
    fileExtension: name.slice(dot),
    ...tags
  })
  return filePath
}

it('searches with the parsed filename and does not write those guesses', async () => {
  const filePath = await track('01 - Artist - Title.flac', { title: '01 - Artist - Title.flac' })
  const summary = await autoFillTrackMetadata({ filePaths: [filePath] })
  expect(mocks.searchMusicBrainz).toHaveBeenCalledWith(
    expect.objectContaining({ title: 'Title', artist: 'Artist', album: undefined })
  )
  expect(mocks.updateTrackMetadata).not.toHaveBeenCalled()
  expect(summary.items[0]).toMatchObject({ status: 'no-match', messageCode: 'NO_RESULT' })
})

it('keeps real tags as the search query', async () => {
  const filePath = await track('01 - Someone - Something.mp3', {
    title: 'One More Time',
    artist: 'Daft Punk',
    trackNo: 7
  })
  await autoFillTrackMetadata({ filePaths: [filePath] })
  expect(mocks.searchMusicBrainz).toHaveBeenCalledWith(
    expect.objectContaining({ title: 'One More Time', artist: 'Daft Punk' })
  )
  const query = mocks.searchMusicBrainz.mock.calls[0][0]
  expect(query.title).not.toBe('Something')
  expect(mocks.updateTrackMetadata).not.toHaveBeenCalled()
})

it('queues an online match instead of writing the filename guess', async () => {
  const filePath = await track('01 - Artist - Title.flac')
  mocks.searchMusicBrainz.mockResolvedValue([
    {
      recordingId: 'rec-1',
      title: 'Official Title',
      artist: 'Official Artist',
      score: 100,
      matchedFields: ['title', 'artist']
    }
  ])
  mocks.fetchMusicBrainzSuggestion.mockResolvedValue({
    suggestion: { title: 'Official Title', artist: 'Official Artist', genre: 'House' }
  })
  const summary = await autoFillTrackMetadata({ filePaths: [filePath] })
  expect(mocks.searchMusicBrainz.mock.calls[0][0]).toMatchObject({
    title: 'Title',
    artist: 'Artist'
  })
  expect(mocks.updateTrackMetadata).not.toHaveBeenCalled()
  expect(summary.items[0].pendingUpdate).toMatchObject({
    title: 'Official Title',
    artist: 'Official Artist',
    genre: 'House'
  })
  expect(summary.items[0].pendingUpdate?.title).not.toBe('Title')
  expect(summary.items[0]).toMatchObject({
    status: 'confirm',
    method: 'search',
    messageCode: 'CONFIRM_PENDING'
  })
})

it('asks Discogs with the parsed fields and does not write a hit that has no identity', async () => {
  const filePath = await track('01 - Artist - Title.mp3')
  mocks.getDiscogsTokenStatus.mockReturnValue({ hasToken: true })
  mocks.searchDiscogs.mockResolvedValue([
    { releaseId: 'rel-1', matchedFields: ['title', 'artist'] }
  ])
  const summary = await autoFillTrackMetadata({ filePaths: [filePath] })
  expect(mocks.searchDiscogs).toHaveBeenCalledWith(
    expect.objectContaining({ title: 'Title', artist: 'Artist' })
  )
  expect(mocks.fetchDiscogsSuggestion).not.toHaveBeenCalled()
  expect(mocks.updateTrackMetadata).not.toHaveBeenCalled()
  expect(summary.items[0]).toMatchObject({ status: 'no-match', messageCode: 'NO_RESULT' })
})

it('asks AcoustID before the filename search and keeps that candidate', async () => {
  const filePath = await track('01 - Artist - Title.flac')
  mocks.getAcoustIdKeyStatus.mockReturnValue({ hasEffectiveKey: true, hasAppKey: true })
  mocks.matchTrackWithAcoustId.mockResolvedValue([
    {
      recordingId: 'fp-1',
      title: 'Printed',
      artist: 'Printed Artist',
      score: 99,
      matchedFields: ['fingerprint'],
      source: 'acoustid',
      acoustIdScore: 0.99
    }
  ])
  mocks.fetchMusicBrainzSuggestion.mockResolvedValue({
    suggestion: { title: 'Printed', artist: 'Printed Artist' }
  })
  const summary = await autoFillTrackMetadata({ filePaths: [filePath] })
  expect(mocks.matchTrackWithAcoustId).toHaveBeenCalled()
  expect(mocks.matchTrackWithAcoustId.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.searchMusicBrainz.mock.invocationCallOrder[0]
  )
  expect(mocks.updateTrackMetadata).not.toHaveBeenCalled()
  expect(summary.items[0].pendingUpdate).toMatchObject({
    title: 'Printed',
    artist: 'Printed Artist'
  })
  expect(summary.items[0]).toMatchObject({ status: 'confirm', method: 'fingerprint' })
})

it('sends a filename version conflict to review instead of writing the parse', async () => {
  const filePath = await track('Artist - Title (Extended Mix).flac')
  mocks.searchMusicBrainz.mockResolvedValue([
    {
      recordingId: 'rec-radio',
      title: 'Title (Radio Edit)',
      artist: 'Artist',
      score: 90,
      matchedFields: ['title']
    }
  ])
  mocks.fetchMusicBrainzSuggestion.mockResolvedValue({
    suggestion: { title: 'Title (Radio Edit)', artist: 'Artist' }
  })
  const summary = await autoFillTrackMetadata({ filePaths: [filePath] })
  expect(mocks.searchMusicBrainz.mock.calls[0][0]).toMatchObject({
    title: 'Title (Extended Mix)',
    artist: 'Artist'
  })
  expect(summary.items[0].status).toBe('review')
  expect(mocks.updateTrackMetadata).not.toHaveBeenCalled()
})
