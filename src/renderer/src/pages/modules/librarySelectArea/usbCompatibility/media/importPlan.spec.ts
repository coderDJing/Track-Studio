// pnpm exec vitest run src/renderer/src/pages/modules/librarySelectArea/usbCompatibility/media
import { describe, expect, it } from 'vitest'
import type { ISongInfo } from 'src/types/globals'
import type {
  Catalog,
  CatalogList,
  Library,
  ListDiff,
  ResolvedTrack
} from '@shared/usbCompatibilityCatalog'
import { describeSelection, planImport } from './importPlan'

function track(id: string, comparison: ResolvedTrack['comparison'] = 'same'): ResolvedTrack {
  const song = { filePath: 'X:/' + id } as ISongInfo
  return { id, bytes: 10, deviceLibrary: song, oneLibrary: song, comparison }
}
const playlist = (libraryType: Library, trackIds: string[]): CatalogList => ({
  id: libraryType === 'deviceLibrary' ? 1 : 2,
  folders: ['Weekend', 'Club'],
  libraryType,
  name: 'SET',
  trackIds
})
const catalog = (status: ListDiff['status'] = 'same', otherIds = ['a', 'b', 'a']): Catalog => ({
  libraries: ['deviceLibrary', 'oneLibrary'],
  errors: [],
  tracks: [],
  playlists: [playlist('deviceLibrary', ['a', 'b', 'a']), playlist('oneLibrary', otherIds)],
  differences: [
    {
      deviceLibrary: 1,
      oneLibrary: 2,
      status,
      missingFromDevice: [],
      missingFromOne: [],
      reordered: []
    }
  ]
})
describe('compatibility import plans', () => {
  it('merges equal pairs once, keeping folders, repeated plays and exact managed copy size', () => {
    const info = describeSelection(catalog(), [track('b'), track('a')])
    expect(info.choose).toBe(false)
    const plan = planImport(info, 'structure', undefined, 'Loose')
    expect(plan).toMatchObject({ bytes: 20, entries: 3, excluded: 0 })
    expect(plan.groups).toHaveLength(1)
    expect(plan.groups[0].folders).toEqual(['Weekend', 'Club'])
    expect(plan.groups[0].sources.map((row) => row.id)).toEqual(['a', 'b', 'a'])
  })
  it.each(['different', 'unknown'] as const)(
    'requires an explicit choice when metadata is %s',
    (comparison) => {
      const info = describeSelection(catalog(), [track('a', comparison)])
      expect(planImport(info, 'new', undefined, 'Loose').groups).toHaveLength(0)
      const both = planImport(info, 'structure', 'both', 'Loose')
      expect(both.groups.map((group) => group.edition)).toEqual(['deviceLibrary', 'oneLibrary'])
      expect(both.groups[0].sources).toHaveLength(2)
      expect(both.bytes).toBe(20)
      expect(planImport(info, 'existing', 'oneLibrary', 'Loose').groups[0].sources[0].library).toBe(
        'oneLibrary'
      )
    }
  )
  it('keeps each source order, excludes unselected entries, and reports omissions', () => {
    const info = describeSelection(catalog('content', ['c', 'b']), [track('a'), track('b')])
    const both = planImport(info, 'structure', 'both', 'Loose')
    expect(both.groups.map((group) => group.sources.map((row) => row.id))).toEqual([
      ['a', 'b', 'a'],
      ['b']
    ])
    expect(both.bytes).toBe(30)
    for (const mode of ['existing', 'new', 'structure'] as const) {
      const one = planImport(info, mode, 'oneLibrary', 'Loose')
      expect(one.excluded).toBe(1)
      expect(one.groups[0].sources.map((row) => row.id)).toEqual(['b'])
    }
  })
  it('does not pair or generate extra versions of ambiguous same-name lists', () => {
    const own = catalog()
    const diff = own.differences[0]
    own.differences = [
      { ...diff, status: 'uncertain', oneLibrary: undefined },
      { ...diff, status: 'uncertain', deviceLibrary: undefined }
    ]
    const info = describeSelection(own, [track('a', 'different')])
    expect(info.ambiguousCount).toBe(2)
    expect(planImport(info, 'structure', 'both', 'Loose').groups).toHaveLength(2)
    expect(
      planImport(info, 'structure', 'oneLibrary', 'Loose').groups.map((group) => group.edition)
    ).toEqual(['oneLibrary'])
  })
  it('never silently merges same-titled unmatched playlists', () => {
    const own = catalog()
    own.differences = []
    const info = describeSelection(own, [track('a'), track('b')])
    expect(
      planImport(info, 'structure', undefined, 'Loose').groups.map(({ edition }) => edition)
    ).toEqual(['deviceLibrary', 'oneLibrary'])
  })
  it('supports OneLibrary-only media without dropping repeats or unassigned tracks', () => {
    const own = catalog()
    own.differences = []
    own.playlists.shift()
    const info = describeSelection(
      own,
      ['b', 'a', 'z'].map((id) => ({ ...track(id, 'single'), deviceLibrary: undefined }))
    )
    const grouped = planImport(info, 'structure', undefined, 'Loose')
    expect(grouped.groups.map((group) => group.title)).toEqual(['SET', 'Loose'])
    expect(grouped.entries).toBe(4)
    const single = planImport(info, 'new', undefined, 'Loose')
    expect(single.groups[0].sources.map((row) => row.id)).toEqual(['a', 'b', 'a', 'z'])
  })
})
