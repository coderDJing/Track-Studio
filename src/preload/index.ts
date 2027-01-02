import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import { HORIZONTAL_BROWSE_TRANSPORT_SNAPSHOT_EVENT } from '@shared/horizontalBrowseTransport'

type IpcListener = Parameters<typeof ipcRenderer.on>[1]
type IpcMethod = 'invoke' | 'send' | 'on'

export interface PreloadApi {
  showFilesPath: (file: File) => string
  getDevRuntimeInfo: () => {
    instanceId: string
  }
}

const sanitizeDevInstanceId = (value: unknown): string =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)

const resolveDevInstanceId = (): string => {
  const isDevRuntime =
    process.env.NODE_ENV === 'development' || !!String(process.env.ELECTRON_RENDERER_URL || '')
  if (!isDevRuntime) return ''
  return sanitizeDevInstanceId(process.env.FRKB_DEV_INSTANCE)
}

const exactInvokeChannels = new Set([
  'auto-import:request',
  'qqmusic:status',
  'qqmusic:membership',
  'qqmusic:login-start',
  'qqmusic:login-poll',
  'qqmusic:login-cancel',
  'qqmusic:logout',
  'qqmusic:playlists',
  'qqmusic:albums',
  'qqmusic:tracks',
  'qqmusic:local-track',
  'qqmusic:play',
  'qqmusic:import',
  'qqmusic:download',
  'qqmusic:localize',
  'qqmusic:delete-local',
  'qqmusic:edit',
  'qqmusic:orphans',
  'qqmusic:remove-local-candidates',
  'qqmusic:cache-usage',
  'qqmusic:clear-cache',
  'qqmusic:append-set',
  'qqmusic:fulfill-set',
  'mixtape:studio-replacement',
  'mixtape:transition-reviews',
  'mixtape:move-transition',
  'mixtape:studio-track-blocks',
  'mixtape:studio-phrases',
  'mixtape:studio-track-splits',
  'mixtape:paste-selection',
  'mixtape:studio-key-change',
  'mixtape:vst',
  'mixtape:sample-clips',
  'mixtape:sample-file-duration',
  'mixtape:audition-stems',
  'mixtape:output-stream',
  'mixtape:export-ableton-als',
  'mixtape:export-rekordbox-set-xml',
  'mixtape:export-traktor-set-nml',
  'mixtape:export-virtualdj-set-xml',
  'mixtape:export-serato-crate',
  'mixtape:export-m3u8-playlist',
  'mixtape:export-cue-sheet',
  'mixtape:export-tracklist-txt',
  'mixtape:export-set-csv',
  'mixtape:export-portable-project',
  'mixtape:import-portable-project',
  'mixtape:inspect-external-playlist',
  'mixtape:import-external-playlist',
  'mixtape:pick-video-cover-image',
  'mixtape:read-video-cover-preview',
  'mixtape:suggest-next-tracks',
  'mixtape:store-mashup-part',
  'pioneer-device-library:import-history',
  'pioneer-device-library:import-preview',
  'pioneer-device-library:import-apply',
  'pioneer-device-library:cleanup-scan',
  'pioneer-device-library:compatibility-scan',
  'pioneer-device-library:compatibility-cancel',
  'pioneer-device-library:compatibility-resolve',
  'pioneer-device-library:cleanup-cancel',
  'pioneer-device-library:cleanup-prepare',
  'pioneer-device-library:cleanup-apply',
  'pioneer-device-library:cleanup-add',
  'pioneer-device-library:cleanup-resolve',
  'pioneer-device-library:cleanup-waveform',
  'pioneer-device-library:cleanup-artwork-preview',
  'pioneer-device-library:cleanup-artwork-apply',
  'pioneer-device-library:cleanup-media-preview',
  'pioneer-device-library:cleanup-media-apply',
  'pioneer-device-library:order-plan',
  'pioneer-device-library:order-prefs',
  'pioneer-device-library:health-probe',
  'play-history:sync',
  'play-history:tracks',
  'pioneer-device-library:import-playlist-to-set',
  'track-versions:list',
  'icloud:state',
  'icloud:watch-directory',
  'icloud:unwatch-directory',
  'icloud:metadata',
  'icloud:cover',
  'icloud:waveform-preview',
  'icloud:choose-folder',
  'icloud:use-default-folder',
  'icloud:choose-destination',
  'icloud:authorize-destination',
  'icloud:list',
  'icloud:folders',
  'icloud:prepare-play',
  'icloud:prepare-local',
  'icloud:evict-local',
  'icloud:bind-analysis',
  'icloud:cancel',
  'icloud:reveal',
  'icloud:copy',
  'optional-component:states',
  'optional-component:download',
  'audio:bpm-fix:prepare',
  'audio:bpm-fix:analyze',
  'audio:bpm-fix:repair',
  'audio:bpm-fix:snapshot',
  'audio:bpm-fix:close',
  'audio:bpm-fix:cancel',
  'changeGlobalShortcut',
  'check-path-exists',
  'check-paths-exist',
  'key-analysis:prioritize-pending',
  'clearTracksFingerprintLibrary',
  'deduplicateSongListByFingerprint',
  'external-library:read',
  'external-library:probe',
  'external-library:check-write',
  'external-library:import-tracks',
  'external-library:load-tree',
  'external-library:missing-rows',
  'external-library:source-revision',
  'external-library:load-playlist-tracks',
  'external-library:load-waveform-overviews',
  'external-library:mutate',
  'delSongsAwaitable',
  'screening:undo',
  'dirPathExists',
  'emptyDir',
  'emptyRecycleBin',
  'exportSongFingerprint',
  'exportSongListToDir',
  'exportSongsToDir',
  'find-db-root-upwards',
  'get-default-database-parent-dir',
  'get-drives',
  'get-file-sizes',
  'get-user-home',
  'get-windows-hide-ext',
  'getLibrary',
  'getLibrary:cached',
  'getSetting',
  'getSongCoverThumb',
  'getSongFingerprintListLength',
  'getSongListTrackCount',
  'importSongFingerprint',
  'library-setup:cancel',
  'library-setup:clearErrorHint',
  'library-setup:getState',
  'library-setup:init',
  'moveSongsToDir',
  'operateFileSystemChange',
  'paths:exists',
  'persistSongCoverDisplayCache',
  'permanentlyDelSongs',
  'recycleBin:permanently-delete-background',
  'playerGlobalShortcut:update',
  'playerGlobalShortcut:updateSeekPercentModifier',
  'playlist:batchTrackCount',
  'playlist:fast-open',
  'playlist:recent-imports',
  'playlist:verify-tracks',
  'probe-database-dir',
  'reSelectLibrary',
  'read-directory',
  'scanSongList',
  'select-audio-files',
  'select-existing-database-file',
  'select-folder',
  'select-songFingerprintFile',
  'setSetting',
  'song:set-track-attributes',
  'spotify:search',
  'sweepSongListCovers'
])

const exactSendChannels = new Set([
  'pioneer-device-library:cancel-inspect-sync',
  'addSongFingerprint',
  'cancelSongCoverSession',
  'checkForUpdates',
  'databaseSchemaMigrationWindow-close',
  'external-open:renderer-ready',
  'file-op-control',
  'key-analysis:queue-deck-idle',
  'key-analysis:queue-playing',
  'key-analysis:queue-visible',
  'library-tree:startup-ready',
  'layoutConfigChanged',
  'main-window-browse-mode-updated',
  'mixtape-drag-session:cancel',
  'mixtape-drag-session:create',
  'mixtape-waveform:queue-visible',
  'mixtape:open',
  'mixtapeWindow-open-dialog',
  'mixtapeWindow-toggle-close',
  'mixtapeWindow-toggle-maximize',
  'mixtapeWindow-toggle-minimize',
  'open-current-library-root-in-explorer',
  'openFileExplorer',
  'openLocalBrowser',
  'openLog',
  'showLogInFolder',
  'outputLog',
  'player:foreground-activity',
  'readSongFile',
  'show-item-in-folder',
  'showWhatsNew',
  'startExternalSongDrag',
  'startImportSongs',
  'toggle-close',
  'toggle-maximize',
  'toggle-minimize',
  'whatsNew-acknowledge',
  'whatsNew-rendered',
  'whatsNew-retry',
  'whatsNew-toggle-close',
  'whatsNew-toggle-minimize'
])

const exactSendTransportChannels = new Set(['horizontal-browse-transport:set-playback-rate-live'])

const exactListenChannels = new Set([
  'auto-import:changed',
  'pioneer-device-library:inspect-sync-progress',
  'pioneer-device-library:cleanup-progress',
  'pioneer-device-library:compatibility-progress',
  'setList:preflight-progress',
  'icloud:copy-progress',
  'icloud:download-progress',
  'icloud:directory-changed',
  'optional-component:state',
  'audio:bpm-fix:updated',
  'audio:bpm-fix:files-changed',
  'audio:quality:changed',
  'addSongFingerprintFinished',
  'analysis-runtime-download-state',
  'app-update:state',
  'demucs-model-download-state',
  'audio:convert:done',
  'cloudSync/error',
  'cloudSync/notice',
  'cloudSync/progress',
  'cloudSync/state',
  'cloudSync/summary',
  'collection-health:snapshot-updated',
  'setLibrarySync/status',
  'setLibrarySync/itemsChanged',
  'playback:release-tracks',
  'curatedLibrarySync/notice',
  'curatedLibrarySync/status',
  'curatedLibrarySync/needsJoin',
  'curatedLibrarySync/playlistsChanged',
  'curated-artists-updated',
  'databaseInitWindow-showErrorHint',
  'databaseInitWindow-schemaMigrationProgress',
  'library-setup:state',
  'dev-songlist-trace:error',
  'dev-songlist-trace:exported',
  'dev-songlist-trace:state',
  'external-open/imported',
  'file-op-interrupted',
  'fingerprints:addExistingFinished',
  HORIZONTAL_BROWSE_TRANSPORT_SNAPSHOT_EVENT,
  'importFinished',
  'key-analysis:locks-changed',
  'key-analysis:manual-batch-end',
  'key-analysis:manual-batch-start',
  'key-analysis:stage-update',
  'layoutConfigReaded',
  'library-merge:open-dialog',
  'library-merge:progress',
  'library-relocate:open-dialog',
  'library-relocate:progress',
  'library-stem-status-updated',
  'curated-library-merge:open-dialog',
  'library-tree-updated',
  'mainWin-max',
  'mainWindowBlur',
  'mixtape-items-removed',
  'mixtape:roster-changed',
  'mixtape:studio-replacement',
  'mixtape:studio-focus-source',
  'mixtape:studio-show-project',
  'mixtape:studio-pick-export-playlist',
  'mixtape-open',
  'mixtape-output:progress',
  'mixtape-stem-cpu-slow-hint',
  'mixtape-stem-runtime-progress',
  'mixtape-stem-status-updated',
  'mixtape-waveform-updated',
  'mixtapeWindow-max',
  'noAudioFileWasScanned',
  'open-global-song-search',
  'openDialogFromTray',
  'player/global-shortcut',
  'playlist:view-refreshed',
  'progressSet',
  'readSongFileError',
  'readedSongFile',
  'recycle-bin:background-delete-completed',
  'recording-library:changed',
  'setting-changed',
  'song-energy-updated',
  'song-grid-batch-updated',
  'song-grid-updated',
  'song-hot-cues-updated',
  'song-key-updated',
  'song-memory-cues-updated',
  'song-structure-updated',
  'song-track-attributes-updated',
  'song-waveform-updated',
  'song-cart:paths-moved',
  'startup:state',
  'theme/system-updated',
  'tray-action',
  'whatsNew-data'
])

const invokePrefixes = [
  'acoustid:',
  'analysis-runtime:',
  'app-update:',
  'audio:convert:',
  'audio:quality:',
  'audio:metadata:',
  'clipboard:',
  'cloudSync/',
  'collection-health:',
  'curatedArtists:',
  'setLibrarySync/',
  'curatedLibrarySync/',
  'dev-songlist-trace:',
  'demucs-model:',
  'discogs:',
  'dj-frkb-analysis:',
  'externalPlaylist:',
  'fingerprints:',
  'horizontal-browse-transport:',
  'key-analysis:',
  'library:',
  'library-stem:',
  'library-merge:',
  'library-relocate:',
  'mini-player:',
  'metadata:',
  'mixtape:', // 包含 mixtape:project:apply-arrangement（BPM 与轨道位置原子写入）
  'mixtape-drag-session:',
  'mixtape-stem-waveform-cache:',
  'mixtape-waveform-raw:',
  'musicbrainz:',
  'netease:',
  'playlist:batchRename:',
  'recordingLibrary:',
  'recycleBin:',
  'rekordbox-xml-export:',
  'saved-filter:',
  'setList:',
  'similarTracks:',
  'song-search:',
  'song-cart:',
  'song-edit:',
  'song:',
  'songList:',
  'track:cache:',
  'unified-display-waveform-cache:',
  'waveform-global-overview-cache:',
  'waveform-list-preview-cache:'
]

const sourceChannelPrefixes = ['pioneer-device-library:', 'rekordbox-desktop-library:']

const isAllowedIpcChannel = (method: IpcMethod, channel: string): boolean => {
  if (!channel) return false
  if (method === 'invoke') {
    return (
      exactInvokeChannels.has(channel) ||
      invokePrefixes.some((prefix) => channel.startsWith(prefix)) ||
      sourceChannelPrefixes.some((prefix) => channel.startsWith(prefix))
    )
  }
  if (method === 'send') {
    return (
      exactSendChannels.has(channel) ||
      exactSendTransportChannels.has(channel) ||
      channel.startsWith('mini-player:') ||
      sourceChannelPrefixes.some((prefix) => channel === `${prefix}stream-preview-waveforms`)
    )
  }
  return (
    exactListenChannels.has(channel) ||
    channel.startsWith('mini-player:') ||
    channel === 'qqmusic:set-updated' ||
    channel.startsWith('netease:') ||
    sourceChannelPrefixes.some(
      (prefix) =>
        channel === `${prefix}preview-waveform-item` || channel === `${prefix}preview-waveform-done`
    )
  )
}

const assertAllowedIpcChannel = (method: IpcMethod, channel: string) => {
  if (isAllowedIpcChannel(method, channel)) return
  throw new Error(`Blocked unauthorized IPC channel: ${method}:${channel}`)
}

const blockedIpcMethod = (method: string): never => {
  throw new Error(`Blocked unsupported IPC method: ${method}`)
}

const safeIpcRenderer = {
  invoke(channel: string, ...args: unknown[]) {
    assertAllowedIpcChannel('invoke', channel)
    return ipcRenderer.invoke(channel, ...args)
  },
  send(channel: string, ...args: unknown[]) {
    assertAllowedIpcChannel('send', channel)
    ipcRenderer.send(channel, ...args)
  },
  on(channel: string, listener: IpcListener) {
    assertAllowedIpcChannel('on', channel)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  },
  once(channel: string, listener: IpcListener) {
    assertAllowedIpcChannel('on', channel)
    ipcRenderer.once(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  },
  removeListener(channel: string, listener: IpcListener) {
    assertAllowedIpcChannel('on', channel)
    ipcRenderer.removeListener(channel, listener)
    return safeIpcRenderer
  },
  removeAllListeners(channel: string) {
    assertAllowedIpcChannel('on', channel)
    ipcRenderer.removeAllListeners(channel)
  },
  postMessage() {
    blockedIpcMethod('postMessage')
  },
  sendSync() {
    blockedIpcMethod('sendSync')
  },
  sendTo() {
    blockedIpcMethod('sendTo')
  },
  sendToHost() {
    blockedIpcMethod('sendToHost')
  }
}

const safeElectronApi = {
  ...electronAPI,
  ipcRenderer: safeIpcRenderer
}

// Custom APIs for renderer
const api: PreloadApi = {
  showFilesPath(file) {
    const path = webUtils.getPathForFile(file)
    return path
  },
  getDevRuntimeInfo() {
    return {
      instanceId: resolveDevInstanceId()
    }
  }
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', safeElectronApi)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    try {
      ipcRenderer.send('outputLog', {
        level: 'error',
        source: 'preload',
        scope: 'context-bridge',
        message: error instanceof Error ? error.stack || error.message : String(error)
      })
    } catch {}
    console.error(error)
  }
} else {
  window.electron = safeElectronApi
  window.api = api
}
