import { afterEach, describe, expect, it } from 'vitest'
import { setLocale } from '@renderer/i18n'
import type { ISongInfo } from '../../../types/globals'
import { getOriginalPlaylistDisplay } from './recycleBinDisplay'
import { getSetPackageFailureLines } from './setPackageMessages'
import { getLibraryMergeErrorMessage, localizeLibraryMergeMessage } from './libraryMergeMessages'

afterEach(() => setLocale('zh-CN'))

describe('localized SET errors and mixtape sources', () => {
  it('uses localized messages for known SET failures and keeps file names', () => {
    setLocale('en-US')
    expect(
      getSetPackageFailureLines({
        ok: false,
        code: 'PLAYLIST_NOT_FOUND',
        message: 'SET 歌单不存在'
      })[0]
    ).toBe('The SET playlist no longer exists. Please select it again.')
    expect(
      getSetPackageFailureLines({
        ok: false,
        code: 'WAVEFORM_READ_FAILED',
        message: '读取曲目波形缓存失败',
        fileNames: ['曲目.mp3']
      })
    ).toEqual(['Could not read the track waveform cache.', '曲目.mp3'])
  })

  it('localizes an existing NetEase mixtape snapshot when the language changes', () => {
    const song = { mixtapeItemId: 'item-1', originalPlaylistPath: '网易云音乐' } as ISongInfo
    setLocale('en-US')
    expect(getOriginalPlaylistDisplay(song)).toBe('NetEase Cloud Music')
    setLocale('zh-CN')
    expect(getOriginalPlaylistDisplay(song)).toBe('网易云音乐')
    expect(getOriginalPlaylistDisplay({ originalPlaylistPath: '网易云音乐' } as ISongInfo)).toBe(
      '网易云音乐'
    )
  })

  it('translates merge errors without altering paths or unknown system errors', () => {
    setLocale('en-US')
    expect(getLibraryMergeErrorMessage({ code: 'MERGE_ALREADY_ACTIVE' }, 'busy')).toBe(
      'A library merge or recovery is already running.'
    )
    expect(getLibraryMergeErrorMessage({ code: 'LIBRARY_BUSY_CANCEL_FAILED' }, 'busy')).toBe('busy')
    expect(localizeLibraryMergeMessage('来源文件在复制过程中发生变化：D:\\音乐\\track.mp3')).toBe(
      'A source file changed during the merge or copy: D:\\音乐\\track.mp3'
    )
    expect(localizeLibraryMergeMessage('EACCES: permission denied')).toBe(
      'EACCES: permission denied'
    )
    setLocale('zh-CN')
    expect(localizeLibraryMergeMessage('库树后台更新尚未完成，请稍后再试')).toBe(
      '库树后台更新尚未完成，请稍后再试'
    )
  })
})
