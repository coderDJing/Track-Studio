import type { BrowserWindow } from 'electron'
import { ipcMain } from 'electron'
import type {
  AutoImportFile,
  AutoImportRequest,
  AutoImportResponse,
  AutoImportRunner
} from '../../shared/autoImport'
import { emptyAutoImportState } from '../../shared/autoImport'
import { mainFilePathKey } from '../filePathComparison'
import { getSongsAnalyseResult } from '../utils'
import store from '../store'
import { log } from '../log'
import FingerprintStore from '../fingerprintStore'
import { isLibraryMergeMutationLocked } from '../services/libraryMerge/runtime'
import { isImportSongsBusy } from '../services/libraryMerge/operationActivity'
import { createAutoImportController } from '../services/autoImport/controller'
import { fileId, watchHistory } from '../services/autoImport/history'
import { resolveAutoImportPlaylist } from '../window/mainWindow/autoImportTarget'

async function checkFingerprints(
  files: AutoImportFile[],
  current: () => boolean,
  validate: (file: AutoImportFile) => Promise<boolean>
) {
  const mode = store.settingConfig.fingerprintMode === 'file' ? 'file' : 'pcm'
  const duplicates = new Set<string>()
  const busy = () => !current() || isLibraryMergeMutationLocked() || isImportSongsBusy()
  if (busy()) return duplicates
  const known = new Set(await FingerprintStore.getFingerprintListForMode(mode))
  for (const file of files) {
    if (busy()) break
    if (!(await validate(file))) continue
    if (file.fingerprint?.mode !== mode) {
      const result = await getSongsAnalyseResult([file.path], () => {}, mode)
      const hash = result.songsAnalyseResult[0]?.sha256_Hash
      if (
        !hash ||
        hash === 'error' ||
        result.songsAnalyseResult[0]?.error ||
        !current() ||
        !(await validate(file))
      )
        continue
      file.fingerprint = { mode, hash }
    }
    const { hash } = file.fingerprint
    if (known.has(hash)) duplicates.add(fileId(file))
    known.add(hash)
  }
  return duplicates
}

export function registerAutoImportHandlers(
  run: AutoImportRunner,
  getWindow: () => BrowserWindow | null
) {
  let current: ReturnType<typeof createAutoImportController> | undefined
  let owner = ''
  const stop = () => {
    current?.close()
    current = undefined
    owner = ''
  }
  ipcMain.handle(
    'auto-import:request',
    async (event, input?: AutoImportRequest): Promise<AutoImportResponse> => {
      const window = getWindow()
      const databaseDir = store.databaseDir
      if (
        !input ||
        !window ||
        window.isDestroyed() ||
        event.sender !== window.webContents ||
        !databaseDir ||
        !['state', 'refresh', 'configure', 'ignore', 'import'].includes(input.action)
      ) {
        return { state: emptyAutoImportState(), error: 'stale' }
      }
      const key = mainFilePathKey(databaseDir)
      if (!current || owner !== key) {
        stop()
        owner = key
        current = createAutoImportController({
          databaseDir,
          ...watchHistory(databaseDir),
          extensions: () => store.settingConfig.audioExt,
          active: () =>
            owner === key &&
            getWindow() === window &&
            !window.isDestroyed() &&
            key === mainFilePathKey(store.databaseDir),
          resolvePlaylist: resolveAutoImportPlaylist,
          run,
          check: checkFingerprints,
          report: (error) => log.error('[auto-import] Folder processing failed', error),
          notify: (state) => {
            if (!window.webContents.isDestroyed())
              window.webContents.send('auto-import:changed', state)
          }
        })
      }
      return current.request(input)
    }
  )
  return stop
}
