import { describe, expect, it } from 'vitest'
import { UsbPdbEditor } from './usbPdbEditor'
import { pdbEntry, standardPdbFixture } from './usbPdbFixtures'
import { planUsbWrite } from './usbWritePlan'

const fixture = () =>
  new UsbPdbEditor(standardPdbFixture([1, 2, 1].map((id, i) => pdbEntry(10, id, i + 1))))
const order = (editor: UsbPdbEditor) =>
  new UsbPdbEditor(editor.toBuffer())
    .snapshot()
    .entries.sort((a, b) => a.entryIndex - b.entryIndex)
    .map((e) => e.trackId)
describe('USB playlist occurrences', () => {
  it.each([
    [0, [2, 1]],
    [2, [1, 2]]
  ] as const)('removes only position %i', (index, expected) => {
    const editor = fixture()
    const plan = planUsbWrite({ deviceLibrary: editor.snapshot() }, 'deviceLibrary', {
      kind: 'remove-from-playlist',
      playlistId: 10,
      expectedTrackIds: [1, 2, 1],
      trackIds: [1],
      memberPositions: [index]
    })
    editor.apply(plan.deviceLibrary!)
    expect(order(editor)).toEqual(expected)
  })
  it('matches exact counts and rejects stale order, ambiguous or reused positions', () => {
    const editor = fixture()
    const snapshots = { deviceLibrary: editor.snapshot() }
    const remove = {
      kind: 'remove-from-playlist' as const,
      playlistId: 10,
      expectedTrackIds: [1, 2, 1],
      trackIds: [1]
    }
    expect(() => planUsbWrite(snapshots, 'deviceLibrary', remove)).toThrow()
    expect(() =>
      planUsbWrite(snapshots, 'deviceLibrary', {
        ...remove,
        memberPositions: [0, 0],
        trackIds: [1, 1]
      })
    ).toThrow()
    expect(() =>
      planUsbWrite(snapshots, 'deviceLibrary', {
        ...remove,
        memberPositions: [0],
        expectedTrackIds: [1, 1, 2]
      })
    ).toThrow()
    const reorder = {
      kind: 'reorder' as const,
      playlistId: 10,
      expectedTrackIds: [1, 2, 1],
      trackIds: [2, 1, 1]
    }
    expect(() =>
      planUsbWrite(snapshots, 'deviceLibrary', { ...reorder, trackIds: [1, 2, 2] })
    ).toThrow()
    editor.apply(planUsbWrite(snapshots, 'deviceLibrary', reorder).deviceLibrary!)
    expect(order(editor)).toEqual([2, 1, 1])
    expect(() =>
      planUsbWrite({ deviceLibrary: editor.snapshot() }, 'deviceLibrary', reorder)
    ).toThrow()
  })
})
