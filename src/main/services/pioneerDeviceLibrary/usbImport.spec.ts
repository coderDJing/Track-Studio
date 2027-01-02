import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { expect, it } from 'vitest'
import { selectImportScope, validateImport } from './usbImportPlan'
import { addImportMembers, emptyUsbCatalog } from './usbImportCatalog'
import { usbImportAudioFolder } from './usbImportMedia'

it('uses the device folder names for missing tags and trailing dots', () => {
  expect(usbImportAudioFolder(' ', '')).toBe('/Contents/UnknownArtist/UnknownAlbum/')
  expect(usbImportAudioFolder('.Uzu', 'the girl I once knew. ')).toBe(
    '/Contents/.Uzu/the girl I once knew_/'
  )
  expect(usbImportAudioFolder(' A/B~C ', 'Cafe\u0301:1')).toBe('/Contents/A_B_C/Café_1/')
  expect(usbImportAudioFolder('CON', 'NUL')).toBe('/Contents/_CON/_NUL/')
})

it('clips artist and album independently without splitting a character or exposing a dot', () => {
  const prefix = '字'.repeat(47)
  expect(usbImportAudioFolder(prefix + 'A1', prefix + 'B')).toBe(
    '/Contents/' + prefix + 'A/' + prefix + 'B/'
  )
  expect(usbImportAudioFolder(prefix + '.', prefix + '.b')).toBe(
    '/Contents/' + prefix + '_/' + prefix + '/'
  )
  expect(usbImportAudioFolder(prefix + '🎧', prefix + ' x')).toBe(
    '/Contents/' + prefix + '/' + prefix + '/'
  )
})

it('routes imports by management state, not the OneLibrary icon used by managed devices', () => {
  const input = {
    rootPath: process.cwd(),
    libraryType: 'deviceLibrary' as const,
    filePaths: [path.resolve('test.wav')]
  }
  expect(selectImportScope('separate', input)).toBe('deviceLibrary')
  expect(selectImportScope('separate', { ...input, scope: 'both' })).toBe('both')
  expect(selectImportScope('unified', input)).toBe('both')
  expect(selectImportScope('pending', input)).toBe('both')
  expect(() => selectImportScope('unified', { ...input, scope: 'oneLibrary' })).toThrow()
  for (const state of ['conflict', 'protected', 'repair', 'interrupted'] as const)
    expect(() => selectImportScope(state, input)).toThrow()
  expect(() => validateImport({ ...input, playlistPath: ['a/b'] })).toThrow()
  expect(() => validateImport({ ...input, filePaths: [path.resolve('test.exe')] })).toThrow()
  expect(() =>
    validateImport({ ...input, preservePlaylistOrder: true, playlistId: 1 })
  ).not.toThrow()
  expect(() => validateImport({ ...input, ...JSON.parse('{"preservePlaylistOrder":1}') })).toThrow()
})

it('appends only missing occurrences in source order and keeps existing playlist edits', () => {
  const c = emptyUsbCatalog()
  const target = addImportMembers(c, ['Set'], [7, 1, 1, 2, 3, 3], undefined, true)
  expect(target.after).toEqual([7, 1, 1, 2, 3, 3])
  const source = [1, 2, 2, 1, 4, 3, 1, 4]
  const merged = [7, 1, 1, 2, 3, 3, 2, 4, 1, 4]
  expect(addImportMembers(c, ['Set'], source, target.id, true).after).toEqual(merged)
  expect(addImportMembers(c, ['Set'], source, undefined, true).after).toEqual(merged)
  expect(addImportMembers(c, ['Tracks'], source).after).toEqual([1, 2, 4, 3])
})

it('rejects ambiguous paths and preserves repeat occurrences', () => {
  const c = emptyUsbCatalog()
  const target = addImportMembers(c, ['A', 'Set'], [1, 2])
  c.playlist_content.push({ playlist_id: target.id, sequenceNo: 3, content_id: 1 })
  c.playlist.push({ ...c.playlist[1], playlist_id: 3, sequenceNo: 2 })
  expect(() => addImportMembers(c, ['A', 'Set'], [3])).toThrow(/歧义/)
  expect(addImportMembers(c, ['A', 'Set'], [1, 3], target.id).after).toEqual([1, 2, 1, 3])
})

it('checks bank names and pad ownership before issuing a USB preview', () => {
  const filePath = path.resolve('test.wav')
  const input = { rootPath: process.cwd(), filePaths: [filePath] }
  const slot = { slot: 7, hotCueSlot: 0, filePath }
  const bank = { name: 'Live A', slots: [slot] }
  expect(() => validateImport({ ...input, hotCueBank: bank, hotCueAutoLoad: false })).not.toThrow()
  for (const name of ['', ' A', 'A/', '\u0000', '\ud800', 'a'.repeat(256)])
    expect(() => validateImport({ ...input, hotCueBank: { ...bank, name } })).toThrow(/Bank/)
  for (const slots of [
    [],
    [slot, slot],
    [{ ...slot, slot: 8 }],
    [{ ...slot, hotCueSlot: -1 }],
    [{ ...slot, filePath: path.resolve('other.wav') }]
  ])
    expect(() => validateImport({ ...input, hotCueBank: { ...bank, slots } })).toThrow(/Bank/)
  expect(() => validateImport({ ...input, ...JSON.parse('{"hotCueAutoLoad":1}') })).toThrow(/载入/)
})

it('round-trips new, unified, independent, pending and single USB exports with native catalog readers', () => {
  const child = spawnSync(
    require('electron') as string,
    ['--require', 'tsx/cjs', path.join(import.meta.dirname, 'usbImport.fixture.ts')],
    {
      cwd: process.cwd(),
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      encoding: 'utf8',
      windowsHide: true,
      timeout: 170000
    }
  )
  expect(child.error).toBeUndefined()
  expect(child.status, child.stderr).toBe(0)
}, 180000)
