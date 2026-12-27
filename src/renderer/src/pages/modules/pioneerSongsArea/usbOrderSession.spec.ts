// pnpm exec vitest run src/renderer/src/pages/modules/pioneerSongsArea/usbOrderSession.spec.ts
import { it, expect, afterEach, vi } from 'vitest'
import type { IPioneerPlaylistTrack, ISongInfo } from 'src/types/globals'
import { usbOrderKeys, type UsbOrderSource, type UsbOrderState } from '@shared/usbOrder'
import { buildSetAutoOrderPlans, type SetAutoOrderSong } from '@shared/setAutoOrder'
import { createUsbOrderSession } from './usbOrderSession'
vi.mock('@renderer/utils/pioneerUsbWrite', () => ({ showPioneerUsbWriteError: vi.fn() }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
afterEach(() => {
  vi.unstubAllGlobals()
})

it('keeps pins on a repeated track, publishes only after commit and can undo after reopening', async () => {
  const source: UsbOrderSource = {
    rootPath: '/USB',
    usbUuid: 'one',
    libraryType: 'deviceLibrary',
    playlistId: 2
  }
  let rows = [1, 2, 1].map(
    (id, i) =>
      ({
        filePath: '/USB/Contents/' + id + '.wav',
        trackId: id,
        rowKey: 'r' + i
      }) as IPioneerPlaylistTrack
  )
  const order = usbOrderKeys(source.rootPath, rows)
  let state: UsbOrderState = {
    revision: null,
    prefs: {
      priority: 'harmonic',
      mode: 'peak',
      harmonyMode: 'mood',
      openerKey: order[2],
      blocks: []
    }
  }
  let commits = 0
  const publish = vi.fn((change: UsbOrderState) => {
    state = change
    return state
  })
  vi.stubGlobal('window', {
    electron: {
      ipcRenderer: {
        invoke: async (
          channel: string,
          payload: SetAutoOrderSong[],
          keys: string[],
          change: UsbOrderState
        ) => {
          if (channel === 'pioneer-device-library:order-plan')
            return {
              tracks: payload,
              plans: buildSetAutoOrderPlans(payload, [], { keepFirst: true })
            }
          if (!change) return state
          expect(commits).toBeGreaterThan(0)
          expect(keys).toEqual(usbOrderKeys(source.rootPath, rows))
          return publish(change)
        }
      }
    }
  })
  let accept = false
  const open = () =>
    createUsbOrderSession(
      source,
      'test',
      () => rows,
      (row) => ({ filePath: row.filePath, title: String(row.trackId), bpm: 120 }) as ISongInfo,
      async (_source, _name, expected, paths, ids) => {
        expect(rows.map((r) => r.trackId)).toEqual(expected)
        expect(paths).toEqual(rows.map((r) => r.filePath.substring(4)))
        if (!accept) return false
        rows = ids.map((id, i) => ({ ...rows.find((r) => r.trackId === id)!, rowKey: 'row' + i }))
        commits++
        return true
      },
      async () => {}
    )
  const usb = open()
  const preview = await usb.invoke({ action: 'preview', playlistUuid: 'p' })
  if (preview.status !== 'preview') throw new Error(preview.status)
  expect(preview.plans.modes.peak.orderedIds[0]).toBe(order[2])
  expect(preview.tracks.map((t) => t.setItemId)).toEqual(order)
  const draft = await usb.invoke({
    action: 'preview',
    playlistUuid: 'p',
    options: { keepFirst: false },
    draftOrderIds: [order[1], order[2], order[0]]
  })
  if (draft.status !== 'preview') throw new Error(draft.status)
  expect(draft.plans.modes.peak.orderedIds[0]).toBe(order[1])
  expect(draft.tracks.map((t) => t.setItemId)).toEqual(order)
  expect(
    await usb.invoke({
      action: 'preview',
      playlistUuid: 'p',
      draftOrderIds: [order[0], order[0], order[2]]
    })
  ).toEqual({ status: 'conflict' })
  const request = {
    playlistUuid: 'p',
    action: 'apply' as const,
    mode: 'peak' as const,
    order: { previousIds: order, orderedIds: [order[2], order[0], order[1]] },
    blocks: [{ id: 'locked', itemIds: [order[0], order[1]] }]
  }
  expect((await usb.invoke(request)).status).toBe('canceled')
  expect(publish).not.toHaveBeenCalled()
  accept = true
  const result = await usb.invoke(request)
  if (result.status !== 'ordered') throw new Error(result.status)
  expect(state.prefs?.blocks[0].itemIds).toEqual([order[2], order[1]])
  expect(state.prefs?.openerKey).toBe(order[0])
  const second = open()
  await second.invoke({ action: 'preview', playlistUuid: 'p' })
  expect(
    (await second.invoke({ action: 'undo', playlistUuid: 'p', undo: result.undo })).status
  ).toBe('restored')
  expect(usbOrderKeys(source.rootPath, rows)).toEqual(order)
  expect(state.prefs?.blocks).toEqual([])
  expect(commits).toBe(2)
})
