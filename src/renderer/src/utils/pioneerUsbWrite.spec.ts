import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prepareAndApplyPioneerUsbWrite } from './pioneerUsbWrite'
import type { PioneerUsbWriteRequest, PioneerUsbWriteSummary } from '@shared/pioneerUsbWrite'

const { invoke, confirm } = vi.hoisted(() => ({ invoke: vi.fn(), confirm: vi.fn() }))
vi.mock('@renderer/components/confirmDialog', () => ({ default: confirm }))
vi.mock('@renderer/utils/translate', () => ({
  t: (key: string, values?: Record<string, unknown>) => `${key}:${JSON.stringify(values || {})}`
}))

const request: PioneerUsbWriteRequest = {
  rootPath: 'E:\\',
  libraryType: 'oneLibrary',
  operation: { kind: 'delete-tracks', trackIds: [7] }
}
const summary: PioneerUsbWriteSummary = {
  libraries: ['deviceLibrary', 'oneLibrary'],
  changedFileCount: 3,
  deletedTrackCount: 1,
  deletedFiles: ['Contents/7.mp3'],
  preservedSharedFileCount: 1
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  invoke.mockResolvedValueOnce({ ok: true, result: { token: 'prepared-token', summary } })
})
afterEach(() => vi.unstubAllGlobals())

describe('USB write preview confirmation', () => {
  const importedHistoryRequest: PioneerUsbWriteRequest = {
    ...request,
    operation: {
      kind: 'delete-history',
      historyId: 2,
      expectedName: 'Friday',
      expectedEntriesHash: 'a'.repeat(64)
    }
  }

  it('offers to keep the original after import without preparing a write', async () => {
    confirm.mockResolvedValue('cancel')
    expect(
      await prepareAndApplyPioneerUsbWrite(importedHistoryRequest, 'Friday', {
        deviceName: 'CODER · OneLibrary',
        afterImport: { summary: 'Added to SET', count: 14 }
      })
    ).toBeNull()
    expect(invoke).not.toHaveBeenCalled()
    expect(confirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        title: 'pioneer.historyImportSucceeded:{}',
        cancelText: 'pioneer.keepHistory:{}',
        confirmOnEnter: false,
        content: expect.arrayContaining([
          'Added to SET',
          'pioneerUsb.previewDevice:{"device":"CODER · OneLibrary"}',
          'pioneer.deleteHistoryScope:{"count":14}'
        ])
      })
    )
  })

  it('prepares and applies the same imported session after a single confirmation', async () => {
    confirm.mockImplementation(async () => {
      expect(invoke).not.toHaveBeenCalled()
      return 'confirm'
    })
    invoke.mockResolvedValueOnce({ ok: true, result: summary })
    expect(
      await prepareAndApplyPioneerUsbWrite(importedHistoryRequest, 'Friday', {
        deviceName: 'CODER · OneLibrary',
        afterImport: { summary: 'Added to SET', count: 14 }
      })
    ).toEqual(summary)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(invoke.mock.calls).toEqual([
      ['pioneer-device-library:prepare-write', importedHistoryRequest],
      ['pioneer-device-library:apply-write', 'prepared-token']
    ])
  })

  it('confirms playback records rather than audio deletion for a history session', async () => {
    const historyRequest: PioneerUsbWriteRequest = {
      ...request,
      operation: { kind: 'delete-history', historyId: 2, expectedName: 'Friday' }
    }
    invoke.mockReset().mockResolvedValueOnce({
      ok: true,
      result: {
        token: 'history-token',
        summary: { ...summary, deletedHistory: { name: 'Friday', trackCount: 14 } }
      }
    })
    confirm.mockResolvedValue('cancel')
    expect(await prepareAndApplyPioneerUsbWrite(historyRequest, 'Friday')).toBeNull()
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      'pioneer-device-library:prepare-write',
      historyRequest
    )
    const options = confirm.mock.calls[0][0]
    expect(options.title).toBe('pioneer.deleteHistory:{}')
    expect(options.content).toContain('pioneer.deleteHistoryScope:{"count":14}')
    expect(options.content).not.toContain('pioneerUsb.deleteWarning:{}')
  })
  it('shows the target drive and deletion count, then cancels without applying', async () => {
    confirm.mockResolvedValue('cancel')
    expect(await prepareAndApplyPioneerUsbWrite(request, 'Delete song')).toBeNull()
    expect(invoke).toHaveBeenCalledExactlyOnceWith('pioneer-device-library:prepare-write', request)
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.arrayContaining([
          'Delete song',
          'pioneerUsb.previewDevice:{"device":"E:\\\\"}',
          'pioneerUsb.previewTracks:{"count":1}',
          'pioneerUsb.deleteWarning:{}'
        ])
      })
    )
  })

  it('saves an ordinary reorder silently through the queued write handler', async () => {
    invoke.mockReset().mockResolvedValue({ ok: true, result: summary })
    const ordinary: PioneerUsbWriteRequest = {
      ...request,
      operation: { kind: 'reorder', playlistId: 11, trackIds: [7, 8] }
    }
    expect(await prepareAndApplyPioneerUsbWrite(ordinary, 'Reorder')).toEqual(summary)
    expect(invoke).toHaveBeenCalledExactlyOnceWith('pioneer-device-library:write', ordinary)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('applies only the approved preview token and returns the committed summary', async () => {
    confirm.mockResolvedValue('confirm')
    invoke.mockResolvedValueOnce({ ok: true, result: summary })
    expect(await prepareAndApplyPioneerUsbWrite(request, 'Delete song')).toEqual(summary)
    expect(invoke.mock.calls).toEqual([
      ['pioneer-device-library:prepare-write', request],
      ['pioneer-device-library:apply-write', 'prepared-token']
    ])
  })

  it('reports stale-preview rejection without retrying a write', async () => {
    confirm.mockResolvedValue('confirm')
    invoke.mockResolvedValueOnce({ ok: false, error: 'USB changed since preview' })
    expect(await prepareAndApplyPioneerUsbWrite(request, 'Delete song')).toBeNull()
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: ['USB changed since preview'], confirmShow: false })
    )
  })
})
