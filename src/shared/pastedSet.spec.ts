import { describe, it, expect } from 'vitest'
import { createSetMatcher, type SetMatchTrack } from './pastedSet'

const track = (
  artist: string,
  title: string,
  filename = artist + ' - ' + title + '.mp3'
): SetMatchTrack => ({
  artist,
  title,
  fileName: filename,
  filePath: '/library/' + filename,
  duration: '4:20',
  songListUUID: 'abc',
  songListPath: 'library/FilterLibrary/list'
})
const original = track('Daft Punk', 'One More Time')
const radio = track('Daft Punk', 'One More Time (Radio Edit)')
const extended = track(
  'Daft Punk',
  'One More Time',
  'Daft Punk - One More Time (Extended Mix).flac'
)
describe('pasted SET tracklists', () => {
  it.each([
    '01. One More Time / DAFT PUNK',
    'Daft Pnk - One More Time',
    'Daft Punk - One Mroe Time'
  ])('identifies %s', (line) => {
    expect(createSetMatcher([original])(line, 1).reason).toBe('matched')
  })
  it('keeps all versions available for an unspecified request', () => {
    expect(
      createSetMatcher([radio, extended, original])('Daft Punk - One More Time', 4)
    ).toMatchObject({ reason: 'choose', position: 4 })
  })
  it.each([
    'Daft Punk-One More Time',
    '[12:34] Daft Punk - One More Time',
    '01. [1:02:34]Daft Punk-One More Time',
    '12:34 01. One More Time / DAFT PUNK'
  ])('accepts common tracklist notation: %s', (line) => {
    expect(createSetMatcher([original])(line, 1)).toMatchObject({
      reason: 'matched',
      candidates: [original]
    })
  })
  it('keeps hyphens inside both fields in either direction', () => {
    const song = track('Jay-Z', 'Abre-Alas')
    for (const line of ['Jay-Z-Abre-Alas', 'Abre-Alas-Jay-Z']) {
      expect(createSetMatcher([song])(line, 1).reason).toBe('matched')
    }
  })
  it.each([
    ['Part 1', 'Part 2'],
    ['Pt. II', 'Pt. III'],
    ['第十部', '第十一部'],
    ['2024', '2025']
  ])('protects numbered recordings: %s and %s', (requested, found) => {
    expect(
      createSetMatcher([track('Example', 'Sunrise ' + found)])('Example - Sunrise ' + requested, 1)
        .reason
    ).toBe('missing')
  })
  it('keeps a number at the start of an artist name', () => {
    expect(createSetMatcher([track('50 Cent', 'Example')])('51 Cent-Example', 1).reason).toBe(
      'missing'
    )
  })
  it.each([
    ['加长版', 'Extended Mix'],
    ['電台版', 'Radio Edit'],
    ['現場版', 'Live'],
    ['伴奏版', 'Instrumental']
  ])('reads filename-only %s and the English equivalent', (label, equivalent) => {
    const song = track('Example', 'Lights', 'Example - Lights ' + label + '.mp3')
    const lookup = createSetMatcher([song])
    expect(lookup('Example-Lights', 1).reason).toBe('choose')
    expect(lookup('Example-Lights (' + equivalent + ')', 1).reason).toBe('matched')
    expect(lookup('Example-Lights（' + label + '）', 1).reason).toBe('matched')
    expect(lookup('Example-Lights (Clean)', 1).reason).toBe('version')
  })
  it('keeps named remixers distinct across languages', () => {
    const song = track('Example', 'Lights', 'Example - Lights (Alice混音版).mp3')
    const lookup = createSetMatcher([song])
    expect(lookup('Example - Lights (Alice Remix)', 1).reason).toBe('matched')
    expect(lookup('Example - Lights (Alixe Remix)', 1).reason).toBe('version')
  })
  it('moves featured credits between fields while preserving who featured', () => {
    const song = track('主唱', '曲名 (feat. 嘉宾)')
    const lookup = createSetMatcher([song])
    expect(lookup('主唱 Ft. 嘉宾-曲名', 1).reason).toBe('matched')
    expect(lookup('主唱 featuring 别人 - 曲名', 1).reason).toBe('version')
    expect(lookup('主唱 - 曲名', 1).reason).toBe('choose')
    expect(
      createSetMatcher([track('主唱', '曲名 feat. 嘉宾 - Extended Mix')])(
        '主唱 ft. 嘉宾 - 曲名 (加长版)',
        1
      ).reason
    ).toBe('matched')
    expect(
      createSetMatcher([track('主唱 ft. 嘉宾', '曲名')])('主唱-曲名（feat. 嘉宾）', 1).reason
    ).toBe('matched')
  })
  it('prefers a complete tagged version over its truncated filename suffix', () => {
    const song = track(
      '208. Artist',
      'Lights (Extended Version)',
      '208. Artist - Lights (Extended Versi.mp3'
    )
    expect(createSetMatcher([song])('01. Lights (Extended Mix) / 208. Artist', 1).reason).toBe(
      'matched'
    )
  })
  it('reads filename version evidence and recognizes aliases', () => {
    expect(
      createSetMatcher([radio, extended])('Daft Punk - One More Time (Extended)', 1)
    ).toMatchObject({ reason: 'matched', candidates: [extended] })
  })
  it('never substitutes a different remix, performance or explicitness', () => {
    for (const [asked, found] of [
      ['Extended Mix', 'Radio Edit'],
      ['Clean', 'Dirty'],
      ['Live', 'Original Mix'],
      ['Carl Cox Remix', 'Fred Again Remix']
    ]) {
      expect(
        createSetMatcher([track('ABC', 'Example (' + found + ')')])(
          'ABC - Example (' + asked + ')',
          1
        ).reason
      ).toBe('version')
    }
  })
  it.each(['ABC - Example Festival Bootleg.mp3', 'Example - Festival Bootleg.mp3'])(
    'retains filename-only version in %s',
    (fileName) => {
      const lookup = createSetMatcher([track('ABC', 'Example', fileName)])
      expect(lookup('ABC - Example', 1).reason).toBe('choose')
      expect(lookup('ABC - Example (Festival Bootleg)', 1).reason).toBe('matched')
    }
  )
  it('leaves title-only matches for review, including same-title recordings', () => {
    expect(createSetMatcher([original])('One More Time', 1).reason).toBe('choose')
    expect(
      createSetMatcher([original, track('Someone Else', 'One More Time')])('One More Time', 2)
        .candidates
    ).toHaveLength(2)
    expect(createSetMatcher([original])('Another Artist - One More Time', 1).reason).toBe('missing')
  })
  it('uses filenames when tags are absent and preserves Chinese characters', () => {
    const song = track('', '', '王菲 - 红豆.flac')
    expect(createSetMatcher([song])('红豆 / 王菲', 1)).toMatchObject({
      reason: 'matched',
      candidates: [song]
    })
  })
})
