import { describe, expect, it } from 'vitest'
import { albumIdentityFromCommon, albumIdentityFromRecord, positiveTagInt } from './albumIdentity'

describe('专辑身份标签', () => {
  it('只接受 1 到 99 的曲号', () => {
    expect(positiveTagInt(3)).toBe(3)
    expect(positiveTagInt('4')).toBe(4)
    expect(positiveTagInt(0)).toBeNull()
    expect(positiveTagInt(100)).toBeNull()
    expect(positiveTagInt('A1')).toBeNull()
  })

  it('从文件标签和曲库缓存读取，缓存缺键时交给体检补读', () => {
    expect(
      albumIdentityFromCommon({
        albumartist: ' Artist ',
        track: { no: 2, of: 8 },
        disk: { no: 1 }
      })
    ).toEqual({ albumArtist: 'Artist', trackNo: 2, trackTotal: 8, discNo: 1 })
    expect(albumIdentityFromRecord({ title: 'Song' })).toBeNull()
    expect(albumIdentityFromRecord({ albumArtist: '', trackNo: null })).toEqual({
      albumArtist: '',
      trackNo: null,
      trackTotal: null,
      discNo: null
    })
  })
})
