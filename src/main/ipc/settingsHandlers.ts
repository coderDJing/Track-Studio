import { BrowserWindow, ipcMain } from 'electron'
import { is } from '@electron-toolkit/utils'
import store from '../store'
import { withFingerprintListMutation } from '../fingerprintStore'
import { applyThemeFromSettings, broadcastSystemThemeIfNeeded } from '../bootstrap/settings'
import { syncWindowsContextMenu } from '../platform/windowsContextMenu'
import { rebuildMacMenusForCurrentFocus } from '../menu/macMenu'
import { saveLibrarySettingsFromConfig } from '../librarySettingsDb'
import { persistSettingConfig, queueSettingUpdate } from '../settingsPersistence'
import { syncWindowScreenshotShortcut } from '../window/mainWindow'
import mainWindow from '../window/mainWindow'
import { CURATED_ARTIST_IMPORT_PROGRESS_ID } from '../../shared/curatedArtistProgress'
import {
  clearCuratedArtistLibrary,
  getCuratedArtistLibrarySnapshot,
  importCuratedArtistsFromTracks,
  replaceCuratedArtistLibrary,
  removeCuratedArtist
} from '../curatedArtistLibrary'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import { normalizeAnalysisBpmRangeId } from '../../shared/analysisBpmRange'
import { normalizeAnalysisConcurrencyMode } from '../../shared/analysisConcurrencyMode'
import {
  isAnalysisGridModeSupported,
  normalizeAnalysisGridMode
} from '../../shared/analysisGridMode'
import { normalizeKeyDetectorMode } from '../../shared/keyDetectorMode'
import { normalizeTrackReanalysisSelection } from '../../shared/trackReanalysisSelection'
import {
  normalizeCloudSyncAutoEnabled,
  normalizeCloudSyncAutoIntervalMs
} from '../../shared/cloudSyncAuto'
import {
  normalizeMetadataFillSourcePreference,
  normalizeMetadataFillThresholds
} from '../../shared/metadataFillConfidence'
import { restartCloudSyncScheduler, runCuratedLibrarySyncTick } from '../cloudSyncScheduler'
import { syncCuratedLibraryLiveSync } from '../curatedLibrarySync/liveSync'

type Dependencies = {
  loadFingerprintList: (mode: 'pcm' | 'file') => Promise<string[]>
}

export function registerSettingsHandlers(deps: Dependencies) {
  ipcMain.handle('getSetting', () => {
    return store.settingConfig
  })

  ipcMain.handle('setSetting', async (_event, setting) => {
    assertLibraryMergeMutationAllowed()
    return queueSettingUpdate(async () => {
      assertLibraryMergeMutationAllowed()
      const requestedGridMode = normalizeAnalysisGridMode(setting?.analysisGridMode)
      const storedGridMode = normalizeAnalysisGridMode(store.settingConfig?.analysisGridMode)
      if (
        requestedGridMode !== storedGridMode &&
        !isAnalysisGridModeSupported(requestedGridMode, { isDevelopment: is.dev })
      ) {
        // 已存 dynamic 不会被静默改回 normal，但禁止在发布启用开关关闭时新写入该模式。
        return { blocked: true, reason: 'dynamic-grid-unavailable' }
      }
      const prevAutoEnabled = normalizeCloudSyncAutoEnabled(
        store.settingConfig?.cloudSyncAutoEnabled
      )
      const prevAutoIntervalMs = normalizeCloudSyncAutoIntervalMs(
        store.settingConfig?.cloudSyncAutoIntervalMs
      )
      const previousSettings = store.settingConfig
      const prevContextMenu = !!previousSettings.enableExplorerContextMenu
      const prevMode = store.settingConfig?.fingerprintMode === 'file' ? 'file' : 'pcm'
      const prevCuratedLibrarySyncEnabled = store.settingConfig?.curatedLibrarySyncEnabled === true
      const fillThresholds = normalizeMetadataFillThresholds(
        setting?.metadataFillAutoSimilarity,
        setting?.metadataFillConfirmSimilarity
      )
      const normalizedSetting = {
        ...setting,
        windowsContextMenuSignature: previousSettings.windowsContextMenuSignature,
        // 冷却截止时间由主进程维护，设置面板打开时的快照可能早已过期。
        errorReportCooldownUntil: previousSettings.errorReportCooldownUntil,
        lastRunAppVersion: previousSettings.lastRunAppVersion,
        // userKey 只能由 cloudSync/config/save 校验后修改，不能被 renderer 的旧设置覆盖。
        cloudSyncUserKey: store.settingConfig.cloudSyncUserKey,
        // 全局快捷键跟随主进程注册结果，普通设置保存不改变它们。
        globalCallShortcut: store.settingConfig.globalCallShortcut,
        playerGlobalShortcuts: store.settingConfig.playerGlobalShortcuts,
        analysisBpmRange: normalizeAnalysisBpmRangeId(setting?.analysisBpmRange),
        analysisConcurrencyMode: normalizeAnalysisConcurrencyMode(setting?.analysisConcurrencyMode),
        analysisGridMode: normalizeAnalysisGridMode(setting?.analysisGridMode),
        keyDetectorMode: normalizeKeyDetectorMode(setting?.keyDetectorMode),
        trackAnalysisSelection: normalizeTrackReanalysisSelection(setting?.trackAnalysisSelection),
        trackReanalysisSelection: normalizeTrackReanalysisSelection(
          setting?.trackReanalysisSelection
        ),
        cloudSyncAutoEnabled: normalizeCloudSyncAutoEnabled(setting?.cloudSyncAutoEnabled),
        cloudSyncAutoIntervalMs: normalizeCloudSyncAutoIntervalMs(setting?.cloudSyncAutoIntervalMs),
        curatedLibrarySyncEnabled: setting?.curatedLibrarySyncEnabled === true,
        metadataFillAutoSimilarity: fillThresholds.autoPercent,
        metadataFillConfirmSimilarity: fillThresholds.confirmPercent,
        metadataFillSourcePreference: normalizeMetadataFillSourcePreference(
          setting?.metadataFillSourcePreference
        )
      }
      const nextMode = normalizedSetting.fingerprintMode === 'file' ? 'file' : 'pcm'
      if (nextMode !== prevMode && store.databaseDir) {
        await withFingerprintListMutation(async () => {
          const list = await deps.loadFingerprintList(nextMode)
          await persistSettingConfig(normalizedSetting)
          store.settingConfig = normalizedSetting
          store.songFingerprintList = list
        })
      } else {
        await persistSettingConfig(normalizedSetting)
        store.settingConfig = normalizedSetting
      }
      await saveLibrarySettingsFromConfig()

      try {
        applyThemeFromSettings()
        broadcastSystemThemeIfNeeded()
        // 向所有窗口广播设置变更，确保主题同步
        const allWindows = BrowserWindow.getAllWindows()
        for (const win of allWindows) {
          try {
            win.webContents.send('setting-changed', normalizedSetting)
          } catch {}
        }
      } catch {}

      syncWindowScreenshotShortcut()

      if (process.platform === 'darwin') {
        rebuildMacMenusForCurrentFocus()
      }

      if (process.platform === 'win32') {
        const nextContextMenu = !!store.settingConfig?.enableExplorerContextMenu
        const menuDetailsChanged =
          previousSettings.language !== normalizedSetting.language ||
          JSON.stringify(previousSettings.audioExt) !== JSON.stringify(normalizedSetting.audioExt)
        if (prevContextMenu !== nextContextMenu || (nextContextMenu && menuDetailsChanged)) {
          await syncWindowsContextMenu()
        }
      }

      const nextAutoEnabled = normalizeCloudSyncAutoEnabled(
        store.settingConfig?.cloudSyncAutoEnabled
      )
      const nextAutoIntervalMs = normalizeCloudSyncAutoIntervalMs(
        store.settingConfig?.cloudSyncAutoIntervalMs
      )
      if (nextAutoEnabled !== prevAutoEnabled || nextAutoIntervalMs !== prevAutoIntervalMs) {
        restartCloudSyncScheduler({
          immediate: nextAutoEnabled && !prevAutoEnabled
        })
      }

      if (normalizedSetting.curatedLibrarySyncEnabled !== prevCuratedLibrarySyncEnabled) {
        syncCuratedLibraryLiveSync()
        restartCloudSyncScheduler({ immediate: false })
        if (normalizedSetting.curatedLibrarySyncEnabled) {
          void runCuratedLibrarySyncTick()
        }
      }
    })
  })

  ipcMain.handle('curatedArtists:get', () => {
    return getCuratedArtistLibrarySnapshot()
  })

  ipcMain.handle('curatedArtists:remove', (_event, artistName) => {
    assertLibraryMergeMutationAllowed()
    return removeCuratedArtist(artistName)
  })

  ipcMain.handle('curatedArtists:clear', () => {
    assertLibraryMergeMutationAllowed()
    return clearCuratedArtistLibrary()
  })

  ipcMain.handle('curatedArtists:setAll', (_event, artists) => {
    assertLibraryMergeMutationAllowed()
    return replaceCuratedArtistLibrary(artists)
  })

  ipcMain.handle(
    'curatedArtists:importFromTracks',
    async (_event, payload: { tracks?: Array<{ artistName?: unknown; filePath?: unknown }> }) => {
      assertLibraryMergeMutationAllowed()
      const progressId = CURATED_ARTIST_IMPORT_PROGRESS_ID
      try {
        return await importCuratedArtistsFromTracks(payload, {
          onProgress: (progress) => {
            mainWindow.instance?.webContents.send('progressSet', {
              id: progressId,
              titleKey:
                progress.stage === 'fingerprint'
                  ? 'settings.curatedArtistTracking.importProgressFingerprint'
                  : 'settings.curatedArtistTracking.importProgressScan',
              now: progress.processed,
              total: progress.total,
              isInitial: progress.processed === 0,
              noProgress: progress.total <= 0
            })
          }
        })
      } finally {
        mainWindow.instance?.webContents.send('progressSet', {
          id: progressId,
          dismiss: true
        })
      }
    }
  )
}
