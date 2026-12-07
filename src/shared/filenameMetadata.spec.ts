import { describe, expect, it } from 'vitest'
import {
  buildMetadataSearchQuery,
  resolveFilenameMetadata,
  type FilenameMetadataInput
} from './filenameMetadata'

const file = (name: string, extra: Partial<FilenameMetadataInput> = {}): FilenameMetadataInput => ({
  filePath: `/library/${name}`,
  fileName: name.replace(/\.[a-z0-9]{2,5}$/i, ''),
  fileExtension: name.match(/\.[a-z0-9]{2,5}$/i)?.[0],
  ...extra
})

describe('filename metadata prefill', () => {
  it.each(['mp3', 'flac', 'wav', 'aiff'])(
    'parses 01 - Artist - Title.%s into track number, artist and title',
    (ext) => {
      const resolved = resolveFilenameMetadata(file(`01 - Artist - Title.${ext}`))
      expect(resolved).toMatchObject({
        trackNo: 1,
        artist: 'Artist',
        title: 'Title',
        fromFilename: { trackNo: true, artist: true, title: true }
      })
      const { payload } = buildMetadataSearchQuery({
        ...file(`01 - Artist - Title.${ext}`),
        filePath: `/library/01 - Artist - Title.${ext}`,
        album: 'Should Not Constrain',
        durationSeconds: 215
      })
      expect(payload).toMatchObject({
        title: 'Title',
        artist: 'Artist',
        album: undefined,
        durationSeconds: 215
      })
      expect(payload?.title).not.toContain('01 -')
      expect(payload?.title).not.toContain(`.${ext}`)
      expect(payload?.artist).not.toContain(`.${ext}`)
    }
  )

  it('reads dotted, parenthesized and Chinese track numbers', () => {
    expect(resolveFilenameMetadata(file('01. Artist - Title.flac'))).toMatchObject({
      trackNo: 1,
      artist: 'Artist',
      title: 'Title'
    })
    expect(resolveFilenameMetadata(file('12) Artist - Title.wav'))).toMatchObject({
      trackNo: 12,
      artist: 'Artist',
      title: 'Title'
    })
    expect(resolveFilenameMetadata(file('1、艺人 - 曲名.mp3'))).toMatchObject({
      trackNo: 1,
      artist: '艺人',
      title: '曲名'
    })
  })

  it('keeps a leading number that belongs to the artist name', () => {
    expect(resolveFilenameMetadata(file('50 Cent - In Da Club.mp3'))).toMatchObject({
      artist: '50 Cent',
      title: 'In Da Club',
      trackNo: undefined
    })
  })

  it('keeps hyphens that belong inside the artist or title', () => {
    expect(resolveFilenameMetadata(file('Jay-Z - Abre-Alas.mp3'))).toMatchObject({
      artist: 'Jay-Z',
      title: 'Abre-Alas'
    })
  })

  it('keeps the version label inside the title', () => {
    expect(resolveFilenameMetadata(file('Artist - Title (Extended Mix).mp3'))).toMatchObject({
      artist: 'Artist',
      title: 'Title (Extended Mix)',
      trackNo: undefined
    })
  })

  it('treats a lite basename fallback, including the extension, as a raw filename', () => {
    const name = '01 - Artist - Title.mp3'
    const input = {
      filePath: `/library/${name}`,
      fileName: name,
      title: name
    }
    expect(resolveFilenameMetadata(input)).toMatchObject({
      trackNo: 1,
      artist: 'Artist',
      title: 'Title',
      fromFilename: { title: true, artist: true, trackNo: true }
    })
    expect(buildMetadataSearchQuery(input).payload).toMatchObject({
      title: 'Title',
      artist: 'Artist'
    })
  })

  it('treats a structured filename stored as the title tag the same way', () => {
    expect(
      resolveFilenameMetadata({
        fileName: '01 - Artist - Title',
        fileExtension: '.mp3',
        title: '01 - Artist - Title'
      })
    ).toMatchObject({ artist: 'Artist', title: 'Title', trackNo: 1 })
  })

  it('does not replace real tags with filename guesses', () => {
    const input = {
      ...file('01 - Someone Else - Something.mp3'),
      title: 'One More Time',
      artist: 'Daft Punk',
      trackNo: 7,
      album: 'Discovery'
    }
    const resolved = resolveFilenameMetadata(input)
    expect(resolved).toMatchObject({
      title: 'One More Time',
      artist: 'Daft Punk',
      trackNo: 7,
      fromFilename: { title: false, artist: false, trackNo: false }
    })
    expect(buildMetadataSearchQuery({ ...input, filePath: input.filePath! }).payload).toMatchObject(
      {
        title: 'One More Time',
        artist: 'Daft Punk',
        album: undefined
      }
    )
  })

  it('fills a missing track number without touching real title and artist', () => {
    expect(
      resolveFilenameMetadata({
        ...file('01 - Daft Punk - One More Time.mp3'),
        title: 'One More Time',
        artist: 'Daft Punk'
      })
    ).toMatchObject({
      title: 'One More Time',
      artist: 'Daft Punk',
      trackNo: 1,
      fromFilename: { title: false, artist: false, trackNo: true }
    })
  })

  it('fills a missing artist when the filename title matches the real title', () => {
    expect(
      resolveFilenameMetadata({
        ...file('Daft Punk - One More Time.mp3'),
        title: 'One More Time'
      })
    ).toMatchObject({
      title: 'One More Time',
      artist: 'Daft Punk',
      fromFilename: { title: false, artist: true, trackNo: false }
    })
  })

  it('does not search a conflicting filename when the artist tag is already real', () => {
    const { payload, resolved } = buildMetadataSearchQuery({
      filePath: '/library/Other - Song.mp3',
      artist: 'Daft Punk',
      title: 'Other - Song.mp3'
    })
    expect(resolved.fromFilename).toEqual({ title: false, artist: false, trackNo: false })
    expect(payload).toMatchObject({ artist: 'Daft Punk', title: undefined })
    expect(payload?.title).toBeUndefined()
    expect(payload?.artist).toBe('Daft Punk')
  })

  it('keeps an album-only search when the filename has no artist/title split', () => {
    expect(
      buildMetadataSearchQuery({
        filePath: '/library/My Track.mp3',
        album: 'Discovery',
        durationSeconds: 180
      }).payload
    ).toMatchObject({
      title: undefined,
      artist: undefined,
      album: 'Discovery',
      durationSeconds: 180
    })
  })

  it('uses a plain filename stem when there are no tags at all', () => {
    expect(buildMetadataSearchQuery({ filePath: '/library/My Track.mp3' }).payload).toMatchObject({
      title: 'My Track',
      artist: undefined
    })
  })

  it('returns no search payload when the name cannot be queried and there is no duration', () => {
    expect(buildMetadataSearchQuery({ filePath: '/library/.mp3' }).payload).toBeNull()
  })
})
