import { afterEach, expect, it, vi } from 'vitest'
import confirm from '@renderer/components/confirmDialog'
import { openRekordboxXmlExportForPlaylist } from './rekordboxXmlExport'

vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/components/rekordboxXmlExportDialog', () => ({
  default: async () => ({
    mode: 'move',
    targetRootDir: '/export',
    exportDirName: 'Demo',
    xmlFileName: 'demo.xml',
    xmlPlaylistName: 'Demo'
  })
}))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it.each([true, false])(
  'shows the cleanup outcome for cancellation (rolled back: %s)',
  async (rolledBack) => {
    const summary = {
      cancelled: true,
      rolledBack,
      libraryChanged: false,
      logPath: '/log.txt',
      errorCode: 'CANCELLED',
      errorMessage: '用户取消了导出'
    }
    vi.stubGlobal('window', {
      electron: {
        ipcRenderer: {
          invoke: vi.fn().mockResolvedValue({ ok: false, summary })
        }
      }
    })
    await openRekordboxXmlExportForPlaylist({
      sourceLibraryName: 'FilterLibrary',
      songListUUID: 'demo',
      songListPath: '/Demo',
      playlistName: 'Demo'
    })
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'rekordboxXmlExport.cancelledTitle',
        content: rolledBack
          ? ['rekordboxXmlExport.failureLibraryUnchanged']
          : [
              'rekordboxXmlExport.rollbackBestEffort',
              'rekordboxXmlExport.failureLibraryUnchanged',
              'rekordboxXmlExport.failureLogHint'
            ]
      })
    )
  }
)
