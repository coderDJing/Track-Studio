let songListScanDiagnosticSequence = 0

export const createSongListScanTraceId = () => {
  songListScanDiagnosticSequence += 1
  return `renderer-${Date.now().toString(36)}-${songListScanDiagnosticSequence.toString(36)}`
}

export const writeSongListScanError = (message: string, details: Record<string, unknown>) => {
  try {
    window.electron.ipcRenderer.send('outputLog', {
      level: 'error',
      source: 'renderer',
      scope: 'playlist-scan-diagnostic',
      message: `${message} ${JSON.stringify(details)}`
    })
  } catch {}
}

/**
 * 打开歌单的端到端耗时（IPC + 落地 + 首屏）观测。
 *
 * 触发条件：单次打开 ≥ SLOW_SONG_LIST_OPEN_LOG_THRESHOLD_MS 才写一行 warn；
 * 走快照命中时通常是几十毫秒，正常使用一行都不会写。
 * 字段：source = 哪一档服务了这次打开（snapshot / cache-verify / full-scan）；
 * tookMs = 从 openSongList 进入到列表落地；itemCount = 行数。
 * 清理条件：确认线上不再出现这条记录后，可以连同 openStartedAtMs 一起删掉。
 */
const SLOW_SONG_LIST_OPEN_LOG_THRESHOLD_MS = 1200

export const writeSongListOpenPerf = (details: {
  source: string
  tookMs: number
  itemCount: number
  songListUUID: string
}) => {
  if (details.tookMs < SLOW_SONG_LIST_OPEN_LOG_THRESHOLD_MS) return
  try {
    window.electron.ipcRenderer.send('outputLog', {
      level: 'warn',
      source: 'renderer',
      scope: 'playlist-open-perf',
      message: `slow open ${JSON.stringify({
        ...details,
        thresholdMs: SLOW_SONG_LIST_OPEN_LOG_THRESHOLD_MS
      })}`
    })
  } catch {}
}
