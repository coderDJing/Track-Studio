// Run: pnpm exec vitest run src/main/netease/albumPrivilege.spec.ts
import { describe, expect, it } from 'vitest'
import {
  albumPlaybackLabel,
  isCopyrightUnplayablePrivilege,
  parseAlbumDetailTracks
} from './albumPrivilege'

const copyrightPrivilege = { id: 1, fee: 0, st: -100, pl: 0, toast: false, plLevel: 'none' }

describe('网易云专辑在线播放权限', () => {
  it('st=-100 或 st<0 且 pl=0 算版权不可播，付费但可播的不算', () => {
    expect(isCopyrightUnplayablePrivilege(copyrightPrivilege)).toBe(true)
    expect(isCopyrightUnplayablePrivilege({ st: -100, pl: 128000, fee: 8 })).toBe(true)
    expect(isCopyrightUnplayablePrivilege({ st: -200, pl: 0, fee: 0 })).toBe(true)
    expect(isCopyrightUnplayablePrivilege({ st: -200, pl: 320000, fee: 0 })).toBe(false)
    expect(isCopyrightUnplayablePrivilege({ st: 0, pl: 999000, fee: 8 })).toBe(false)
    expect(isCopyrightUnplayablePrivilege({ st: 0, pl: 0, fee: 8 })).toBe(false)
    expect(isCopyrightUnplayablePrivilege({ st: 0, pl: 0, fee: 1 })).toBe(false)
    expect(isCopyrightUnplayablePrivilege(null)).toBe(false)
    expect(isCopyrightUnplayablePrivilege({})).toBe(false)
  })

  it('顶层 songs 的 privilege 才算数，曲目自己的 fee/st 不能把数字专辑误判成版权', () => {
    const parsed = parseAlbumDetailTracks(
      {
        code: 200,
        album: { id: 382082218, songs: [], size: 2 },
        songs: [
          { id: 11, fee: 8, st: 1, name: 'Always Be There', privilege: copyrightPrivilege },
          {
            id: 22,
            fee: 8,
            st: 1,
            privilege: { ...copyrightPrivilege, id: 22, st: '-100', pl: '0' }
          }
        ]
      },
      '382082218'
    )
    expect(parsed.ids).toEqual(['11', '22'])
    expect(parsed.playback).toBe('copyright')
    expect(albumPlaybackLabel(parsed.playback)).toBe('copyright-unplayable')
    expect(parsed.reason).toBe('全部 2 首 privilege.st=-100 pl=0')
  })

  it('fee=8 但 privilege 可播时，整张专辑保持可播', () => {
    const parsed = parseAlbumDetailTracks(
      {
        code: 200,
        album: { songs: [] },
        songs: [
          { id: 1, fee: 8, st: -100, privilege: { st: 0, pl: 999000, fee: 8 } },
          { id: 2, fee: 8, privilege: { st: 0, pl: 320000, fee: 1 } }
        ]
      },
      '1'
    )
    expect(parsed.playback).toBe('playable')
    expect(parsed.reason).toBe('可播=2 缺权限=0')
  })

  it('有的能播、有的不能时，不把整张专辑标成版权不可播', () => {
    const parsed = parseAlbumDetailTracks(
      {
        code: 200,
        songs: [
          { id: 1, privilege: { st: -100, pl: 0, fee: 0 } },
          { id: 2, privilege: { st: 0, pl: 320000, fee: 8 } }
        ]
      },
      '9'
    )
    expect(parsed.playback).toBe('mixed')
    expect(parsed.reason).toContain('不可播=1')
    expect(parsed.reason).toContain('可播=1')
    expect(parsed.reason).toContain('不把整张专辑标成暂时无法播放')
  })

  it('缺少 privilege 时不能宣称整张专辑都不可播', () => {
    const missing = parseAlbumDetailTracks(
      { code: 200, album: { songs: [{ id: 11 }, { id: 22 }] } },
      '9'
    )
    expect(missing.ids).toEqual(['11', '22'])
    expect(missing.playback).toBe('unknown')
    expect(missing.reason).toContain('缺权限=2')

    const partial = parseAlbumDetailTracks(
      {
        code: 200,
        songs: [{ id: 1, privilege: { st: -100, pl: 0 } }, { id: 2 }]
      },
      '9'
    )
    expect(partial.playback).toBe('mixed')
    expect(partial.reason).toContain('缺权限=1')
  })

  it('平行的 privileges 数组按曲目 id 对齐', () => {
    const parsed = parseAlbumDetailTracks(
      {
        code: 200,
        album: { songs: [] },
        songs: [{ id: 7, fee: 8, st: 1 }],
        privileges: [{ id: 7, st: -100, pl: 0, fee: 0 }]
      },
      '7'
    )
    expect(parsed.ids).toEqual(['7'])
    expect(parsed.playback).toBe('copyright')
  })

  it('没有专辑对象也没有 songs 时抛出，而不是当成空专辑', () => {
    expect(() => parseAlbumDetailTracks({ code: 200 }, '9')).toThrow(/没有返回详情/)
  })
})
