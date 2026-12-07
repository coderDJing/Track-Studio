import { describe, expect, it } from 'vitest'
import type { ITrackMetadataDetail } from 'src/types/globals'
import { applyFilenamePrefill, buildMetadataChanges } from './metadataEditDraft'

function detail(name: string, extra: Partial<ITrackMetadataDetail> = {}): ITrackMetadataDetail {
  const dot = name.lastIndexOf('.')
  return {
    filePath: `/library/${name}`,
    fileName: dot >= 0 ? name.slice(0, dot) : name,
    fileExtension: dot >= 0 ? name.slice(dot) : '',
    ...extra
  }
}

describe('metadata draft filename prefill', () => {
  it('prefills an editable draft and leaves the file detail untouched until confirm', () => {
    const source = detail('01 - Artist - Title.mp3')
    const before = { ...source }
    const { draft, seed } = applyFilenamePrefill(source)
    expect(source).toEqual(before)
    expect(seed).toEqual({ title: 'Title', artist: 'Artist', trackNo: '1' })
    expect(draft.title).toBe('Title')
    expect(draft.artist).toBe('Artist')
    expect(draft.trackNo).toBe('1')
    expect(buildMetadataChanges(source, draft)).toMatchObject({
      title: 'Title',
      artist: 'Artist',
      trackNo: 1
    })
  })

  it('does not overwrite real tags with filename guesses', () => {
    const source = detail('01 - Someone - Something.mp3', {
      title: 'One More Time',
      artist: 'Daft Punk',
      trackNo: 7
    })
    const { draft, seed } = applyFilenamePrefill(source)
    expect(seed).toEqual({ title: '', artist: '', trackNo: '' })
    expect(draft).toMatchObject({ title: 'One More Time', artist: 'Daft Punk', trackNo: '7' })
    expect(buildMetadataChanges(source, draft)).toEqual({})
  })

  it('turns a basename fallback title into editable fields without writing them', () => {
    const source = detail('01 - Artist - Title.flac', { title: '01 - Artist - Title.flac' })
    const { draft } = applyFilenamePrefill(source)
    expect(source.title).toBe('01 - Artist - Title.flac')
    expect(draft).toMatchObject({ title: 'Title', artist: 'Artist', trackNo: '1' })
    expect(buildMetadataChanges(source, draft).title).toBe('Title')
  })
})
