import { expect, it } from 'vitest'
import type { IDir } from 'src/types/globals'
import { calculateFileSystemOperations } from './diffLibraryTree'

const tree = (names: Record<string, string>): IDir => ({
  uuid: 'root',
  dirName: 'library',
  type: 'root',
  children: Object.entries(names).map(([uuid, dirName]) => ({ uuid, dirName, type: 'songList' }))
})

it('emits only named creations and ignores drafts in both snapshots', () => {
  const old = tree({ abandoned: '', first: '', existing: 'Old' })
  const next = tree({ second: '', first: 'Named', existing: 'New' })
  expect(calculateFileSystemOperations(old, next).map(({ type, uuid }) => [type, uuid])).toEqual([
    ['rename', 'existing'],
    ['create', 'first']
  ])
})

const folder = (uuid: string, children: IDir[] = []): IDir => ({
  uuid,
  dirName: uuid,
  type: 'dir',
  children
})

it.each([false, true])(
  'moves a populated folder only once, source visited first: %s',
  (sourceFirst) => {
    const group = folder('Group', [folder('Nested', [folder('Playlist')])])
    const layout = (inSource: boolean) => {
      const source = folder('Source', inSource ? [group] : [])
      const target = folder('Target', inSource ? [] : [group])
      return folder('library', sourceFirst ? [source, target] : [target, source])
    }
    expect(calculateFileSystemOperations(layout(true), layout(false))).toEqual([
      expect.objectContaining({
        type: 'move',
        uuid: 'Group',
        path: 'library/Source/Group',
        newPath: 'library/Target/Group'
      })
    ])
  }
)

it('preserves independent edits inside a moved folder', () => {
  const old = folder('library', [
    folder('A', [folder('Group', [folder('Gone'), folder('Keep')])]),
    folder('B')
  ])
  const next = folder('library', [
    folder('A'),
    folder('B', [folder('Group', [{ ...folder('Keep'), dirName: 'Renamed' }, folder('Added')])])
  ])
  expect(
    calculateFileSystemOperations(old, next).map(({ type, path, newPath }) => [type, path, newPath])
  ).toEqual([
    ['delete', 'library/A/Group/Gone', undefined],
    ['rename', 'library/A/Group/Keep', 'library/A/Group/Renamed'],
    ['move', 'library/A/Group', 'library/B/Group'],
    ['create', 'library/B/Group/Added', undefined]
  ])
})

it('uses the relocated source path when reorganizing a child of a moved folder', () => {
  const child = folder('Child')
  const old = folder('library', [folder('Group', [child]), folder('Destination')])
  const next = folder('library', [
    folder('Destination', [folder('Group', [folder('New', [child])])])
  ])
  expect(
    calculateFileSystemOperations(old, next).map(({ type, path, newPath }) => [type, path, newPath])
  ).toEqual([
    ['move', 'library/Group', 'library/Destination/Group'],
    ['create', 'library/Destination/Group/New', undefined],
    ['move', 'library/Destination/Group/Child', 'library/Destination/Group/New/Child']
  ])
})
