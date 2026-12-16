import { computed, reactive, ref, watch } from 'vue'
import {
  EMPTY_APP_UPDATE_STATE,
  normalizeAppUpdateState,
  type AppUpdateState
} from '@shared/appUpdate'
import {
  OPTIONAL_COMPONENT_LABEL_KEYS,
  type OptionalComponentDownloadState,
  type OptionalComponentId
} from '@shared/optionalComponentDownloads'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import { formatAnalysisRuntimeBytes } from '@renderer/utils/analysisRuntimeDownloadUi'
import {
  downloadOptionalComponent,
  useOptionalComponentDownloads
} from './useOptionalComponentDownloads'

/**
 * 统一的下载任务视图：组件、分析运行时、超高质量模型、应用更新四类来源
 * 全部收敛成同一张卡片的一行。卡片只消费这里导出的数据，不再各自维护进度 UI。
 */
export type DownloadTaskKind = 'update' | 'runtime' | 'model' | 'component'

export type DownloadTaskStatus =
  | 'checking'
  | 'latest'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'ready'
  | 'downloaded'
  | 'failed'

export type DownloadTaskActionId =
  'retry' | 'download-update' | 'install-update' | 'release-notes' | 'manual-download' | 'dismiss'

export type DownloadTaskAction = {
  id: DownloadTaskActionId
  label: string
  primary?: boolean
  disabled?: boolean
  disabledHint?: string
}

export type DownloadTaskView = {
  id: string
  kind: DownloadTaskKind
  label: string
  status: DownloadTaskStatus
  statusText: string
  percent: number | null
  detail: string
  error: string
  actions: DownloadTaskAction[]
}

/** 任务进入这些状态后需要用户点一下（立即安装 / 重试），值得把卡片弹出来。 */
const ATTENTION_REQUIRED_STATUSES: ReadonlySet<DownloadTaskStatus> = new Set([
  'downloaded',
  'failed'
])

export type DownloadTaskSnapshotEntry = { id: string; status: DownloadTaskStatus }

/**
 * 任务快照变化是否该自动展开卡片（纯函数，便于单测）：
 * 1) 出现新任务（例如重启后才发现新版本）；
 * 2) 已有任务从进行中进入需要用户操作的状态——应用更新下载完成待安装、下载失败待重试。
 * 单纯的百分比刷新不算，用户手动最小化后不会被进度反复弹开。
 */
export const shouldAutoExpandOnTaskChange = (
  previous: ReadonlyMap<string, DownloadTaskStatus>,
  next: readonly DownloadTaskSnapshotEntry[]
): boolean =>
  next.some((entry) => {
    const previousStatus = previous.get(entry.id)
    if (previousStatus === undefined) return true
    return previousStatus !== entry.status && ATTENTION_REQUIRED_STATUSES.has(entry.status)
  })

export type ModelDownloadState = {
  status: 'idle' | 'downloading' | 'extracting' | 'ready' | 'failed'
  percent: number
  downloadedBytes: number
  totalBytes: number
  archiveSize: number
  error: string
  startedInSession: boolean
}

const COLLAPSED_STORAGE_KEY = 'frkb.downloadTasksCollapsed'

const appUpdate = reactive<AppUpdateState>({ ...EMPTY_APP_UPDATE_STATE })
const modelDownload = reactive<ModelDownloadState>({
  status: 'idle',
  percent: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  archiveSize: 0,
  error: '',
  startedInSession: false
})

/** 本次运行内被“稍后”掉的任务：不落盘，重启后重新提示。 */
const dismissedIds = reactive(new Set<string>())
const retryingIds = reactive(new Set<string>())

const readCollapsed = (): boolean => {
  try {
    return window.localStorage.getItem(COLLAPSED_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

const collapsed = ref(readCollapsed())

const clampPercent = (value: unknown) =>
  Math.max(0, Math.min(100, Math.round((Number(value) || 0) * 10) / 10))

const normalizeModelStatus = (value: unknown): ModelDownloadState['status'] => {
  return value === 'downloading' ||
    value === 'extracting' ||
    value === 'ready' ||
    value === 'failed'
    ? value
    : 'idle'
}

const applyAppUpdateState = (payload: unknown) => {
  const next = normalizeAppUpdateState(payload)
  if (next.updatedAt <= appUpdate.updatedAt) return
  if (next.revealRequest > appUpdate.revealRequest) {
    dismissedIds.delete('update')
    collapsed.value = false
  }
  Object.assign(appUpdate, next)
}

const applyModelDownloadState = (payload: unknown) => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return
  const record = payload as Record<string, unknown>
  const status = normalizeModelStatus(record.status)
  modelDownload.status = status
  modelDownload.percent = clampPercent(record.percent)
  modelDownload.downloadedBytes = Math.max(0, Number(record.downloadedBytes) || 0)
  modelDownload.totalBytes = Math.max(0, Number(record.totalBytes) || 0)
  modelDownload.archiveSize = Math.max(0, Number(record.archiveSize) || 0)
  modelDownload.error = typeof record.error === 'string' ? record.error.slice(0, 300) : ''
  if (status === 'downloading' || status === 'extracting') {
    modelDownload.startedInSession = true
    dismissedIds.delete('model')
  }
  if (status === 'ready') {
    modelDownload.startedInSession = false
  }
}

const invoke = (channel: string, ...args: unknown[]) =>
  window.electron.ipcRenderer.invoke(channel, ...args)

const bindCardEvents = () => {
  if (typeof window === 'undefined' || !window.electron?.ipcRenderer) return
  window.electron.ipcRenderer.on('app-update:state', (_event: unknown, payload: unknown) => {
    applyAppUpdateState(payload)
  })
  window.electron.ipcRenderer.on(
    'demucs-model-download-state',
    (_event: unknown, payload: unknown) => {
      applyModelDownloadState(payload)
    }
  )
}
bindCardEvents()

let appUpdateSynced = false
const syncAppUpdateState = async () => {
  if (appUpdateSynced) return
  appUpdateSynced = true
  try {
    applyAppUpdateState(await invoke('app-update:get-state'))
  } catch {
    // 通道未注册时（例如窗口早于服务初始化）静默跳过，后续会靠状态推送补齐。
  }
}

const startUpdateDownload = async () => {
  if (retryingIds.has('update')) return
  retryingIds.add('update')
  try {
    applyAppUpdateState(await invoke('app-update:download'))
  } catch {
    // 失败原因由主进程状态机推送，这里不再重复提示。
  } finally {
    retryingIds.delete('update')
  }
}

const installUpdate = async () => {
  if (retryingIds.has('update')) return
  retryingIds.add('update')
  try {
    applyAppUpdateState(await invoke('app-update:install'))
  } catch {
    // 同上。
  } finally {
    retryingIds.delete('update')
  }
}

const startModelDownload = async () => {
  if (retryingIds.has('model')) return
  retryingIds.add('model')
  try {
    await invoke('demucs-model:download-ultra')
  } catch (error) {
    modelDownload.status = 'failed'
    modelDownload.error = error instanceof Error ? error.message : String(error || '')
    modelDownload.startedInSession = true
  } finally {
    retryingIds.delete('model')
  }
}

const retryComponent = async (id: OptionalComponentId) => {
  const taskId = componentTaskId(id)
  if (retryingIds.has(taskId)) return
  dismissedIds.delete(taskId)
  retryingIds.add(taskId)
  try {
    await downloadOptionalComponent(id)
  } finally {
    retryingIds.delete(taskId)
  }
}

let openingReleaseNotes = false
const openReleaseNotes = async () => {
  if (openingReleaseNotes) return
  openingReleaseNotes = true
  try {
    const { version, releaseDate, channel, releaseNotes, releaseNotesLoading } = appUpdate
    const { default: openReleaseNotesDialog } =
      await import('@renderer/components/releaseNotesDialog')
    await openReleaseNotesDialog({
      version,
      releaseDate,
      channel,
      releaseNotes,
      loading: releaseNotesLoading && !releaseNotes
    })
  } finally {
    openingReleaseNotes = false
  }
}

const dismissTask = (taskId: string) => {
  dismissedIds.add(taskId)
}

const componentTaskId = (id: OptionalComponentId) => `component:${id}`

const formatBytesPair = (downloaded: number, total: number) => {
  if (total <= 0) return ''
  return `${formatAnalysisRuntimeBytes(downloaded)} / ${formatAnalysisRuntimeBytes(total)}`
}

const formatReleaseDate = (value: string): string => {
  const date = new Date(value)
  if (!value || Number.isNaN(date.getTime())) return ''
  const pad = (input: number) => String(input).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const buildUpdateTask = (
  appUpdate: AppUpdateState,
  dismissed: ReadonlySet<string>
): DownloadTaskView[] => {
  const status = appUpdate.status
  if (status === 'idle') return []
  // 启动静默检查的中间态与“已是最新”不打扰用户。
  if (appUpdate.silent && (status === 'checking' || status === 'latest')) return []
  if (dismissed.has('update')) return []

  const base = {
    id: 'update',
    kind: 'update' as const,
    label: t('downloadTasks.appUpdate')
  }

  if (status === 'checking') {
    return [
      {
        ...base,
        status: 'checking',
        statusText: t('downloadTasks.updateChecking'),
        percent: null,
        detail: '',
        error: '',
        actions: []
      }
    ]
  }

  if (status === 'latest') {
    return [
      {
        ...base,
        status: 'latest',
        statusText: t('downloadTasks.updateLatest', { version: appUpdate.version }),
        percent: null,
        detail: '',
        error: '',
        actions: [{ id: 'dismiss', label: t('downloadTasks.dismiss') }]
      }
    ]
  }

  if (status === 'available') {
    // 无法原地替换的环境（macOS 从 DMG 运行、应用目录只读、旧版本未签名）不给「下载 + 重启安装」，
    // 直接引导手动下载，避免点下去下载完却在安装阶段无声失败。
    const manualOnly = appUpdate.installMode === 'manual'
    const releasedAt = formatReleaseDate(appUpdate.releaseDate)
    return [
      {
        ...base,
        status: 'available',
        statusText: t('downloadTasks.updateAvailable', { version: appUpdate.version }),
        percent: null,
        detail: manualOnly
          ? [t('downloadTasks.updateManualInstall'), releasedAt].filter(Boolean).join(' · ')
          : releasedAt,
        error: '',
        actions: [
          manualOnly
            ? {
                id: 'manual-download' as const,
                label: t('downloadTasks.manualDownload'),
                primary: true
              }
            : { id: 'download-update' as const, label: t('downloadTasks.download'), primary: true },
          {
            id: 'release-notes',
            label: t('downloadTasks.viewReleaseNotes'),
            disabled: appUpdate.releaseNotesLoading && !appUpdate.releaseNotes,
            disabledHint: t('update.releaseNotesLoading')
          },
          { id: 'dismiss', label: t('downloadTasks.later') }
        ]
      }
    ]
  }

  if (status === 'downloading') {
    const knownSize = appUpdate.totalBytes > 0
    return [
      {
        ...base,
        status: 'downloading',
        statusText: knownSize
          ? t('downloadTasks.updateDownloading', { percent: Math.round(appUpdate.percent) })
          : t('downloadTasks.updateDownloadingUnknown'),
        percent: knownSize ? appUpdate.percent : null,
        detail: knownSize
          ? formatBytesPair(appUpdate.transferredBytes, appUpdate.totalBytes)
          : appUpdate.transferredBytes > 0
            ? t('downloadTasks.updateTransferred', {
                size: formatAnalysisRuntimeBytes(appUpdate.transferredBytes)
              })
            : '',
        error: '',
        actions: []
      }
    ]
  }

  if (status === 'installing') {
    return [
      {
        ...base,
        status: 'installing',
        statusText: t('downloadTasks.updateInstalling'),
        percent: null,
        detail: appUpdate.version ? `v${appUpdate.version}` : '',
        error: '',
        actions: []
      }
    ]
  }

  if (status === 'downloaded') {
    const manualOnly = appUpdate.installMode === 'manual'
    return [
      {
        ...base,
        status: 'downloaded',
        statusText: t(
          appUpdate.error ? 'downloadTasks.updateInstallFailed' : 'downloadTasks.updateDownloaded'
        ),
        percent: 100,
        detail:
          appUpdate.errorKind === 'busy'
            ? t('downloadTasks.updateInstallBusy')
            : manualOnly
              ? t('downloadTasks.updateManualInstall')
              : appUpdate.version
                ? `v${appUpdate.version}`
                : '',
        error: appUpdate.error,
        actions: [
          manualOnly
            ? { id: 'manual-download', label: t('downloadTasks.manualDownload'), primary: true }
            : { id: 'install-update', label: t('downloadTasks.installNow'), primary: true },
          ...(!manualOnly && appUpdate.error
            ? [{ id: 'manual-download' as const, label: t('downloadTasks.manualDownload') }]
            : []),
          {
            id: 'release-notes',
            label: t('downloadTasks.viewReleaseNotes'),
            disabled: appUpdate.releaseNotesLoading && !appUpdate.releaseNotes,
            disabledHint: t('update.releaseNotesLoading')
          },
          { id: 'dismiss', label: t('downloadTasks.later') }
        ]
      }
    ]
  }

  return [
    {
      ...base,
      status: 'failed',
      statusText:
        appUpdate.errorKind === 'unsupported'
          ? t('downloadTasks.updateUnavailable')
          : appUpdate.errorKind === 'network'
            ? t('downloadTasks.updateNetworkFailed')
            : t('downloadTasks.updateFailed'),
      percent: null,
      detail: '',
      error: appUpdate.error,
      actions: [
        ...(appUpdate.errorKind === 'unsupported'
          ? []
          : [{ id: 'retry' as const, label: t('downloadTasks.retry'), primary: true }]),
        { id: 'manual-download', label: t('downloadTasks.manualDownload') },
        { id: 'dismiss', label: t('downloadTasks.later') }
      ]
    }
  ]
}

export type RuntimeDownloadStateLike = {
  status: string
  percent: number
  downloadedBytes: number
  totalBytes: number
  archiveSize: number
  title: string
}

const buildRuntimeTask = (state: RuntimeDownloadStateLike): DownloadTaskView[] => {
  if (state.status === 'downloading') {
    const total = Math.max(state.totalBytes, state.archiveSize)
    return [
      {
        id: 'runtime',
        kind: 'runtime',
        label: t('downloadTasks.analysisRuntime'),
        status: 'downloading',
        statusText: t('downloadTasks.statusDownloading', { percent: Math.round(state.percent) }),
        percent: clampPercent(state.percent),
        detail: formatBytesPair(state.downloadedBytes, total),
        error: '',
        actions: []
      }
    ]
  }
  if (state.status === 'extracting') {
    return [
      {
        id: 'runtime',
        kind: 'runtime',
        label: t('downloadTasks.analysisRuntime'),
        status: 'installing',
        statusText: t('downloadTasks.statusExtracting'),
        percent: null,
        detail: state.title,
        error: '',
        actions: []
      }
    ]
  }
  return []
}

const buildModelTask = (
  modelDownload: ModelDownloadState,
  dismissed: ReadonlySet<string>
): DownloadTaskView[] => {
  const status = modelDownload.status
  const visible =
    status === 'downloading' ||
    status === 'extracting' ||
    (status === 'failed' && modelDownload.startedInSession)
  if (!visible || dismissed.has('model')) return []

  const label = t('downloadTasks.ultraModel')
  if (status === 'failed') {
    return [
      {
        id: 'model',
        kind: 'model',
        label,
        status: 'failed',
        statusText: t('downloadTasks.statusFailed'),
        percent: null,
        detail: '',
        error: modelDownload.error,
        actions: [
          { id: 'retry', label: t('downloadTasks.retry'), primary: true },
          { id: 'dismiss', label: t('downloadTasks.later') }
        ]
      }
    ]
  }
  const total = Math.max(modelDownload.totalBytes, modelDownload.archiveSize)
  return [
    {
      id: 'model',
      kind: 'model',
      label,
      status: status === 'extracting' ? 'installing' : 'downloading',
      statusText:
        status === 'extracting'
          ? t('downloadTasks.statusExtracting')
          : t('downloadTasks.statusDownloading', { percent: Math.round(modelDownload.percent) }),
      percent: status === 'extracting' ? null : clampPercent(modelDownload.percent),
      detail: status === 'extracting' ? '' : formatBytesPair(modelDownload.downloadedBytes, total),
      error: '',
      actions: []
    }
  ]
}

const buildComponentTasks = (
  components: OptionalComponentDownloadState[],
  dismissed: ReadonlySet<string>
): DownloadTaskView[] =>
  components
    .filter((state) => !dismissed.has(componentTaskId(state.id)))
    .map((state) => {
      const id = componentTaskId(state.id)
      const label = t(OPTIONAL_COMPONENT_LABEL_KEYS[state.id])
      const percent = clampPercent(state.percent)
      const status: DownloadTaskStatus =
        state.status === 'installing'
          ? 'installing'
          : state.status === 'ready'
            ? 'ready'
            : state.status === 'failed'
              ? 'failed'
              : 'downloading'
      const statusText =
        state.status === 'downloading'
          ? t('downloadTasks.statusDownloading', { percent: Math.round(percent) })
          : state.status === 'installing'
            ? t('downloadTasks.statusInstalling')
            : state.status === 'ready'
              ? t('downloadTasks.statusReady')
              : t('downloadTasks.statusFailed')
      return {
        id,
        kind: 'component' as const,
        label,
        status,
        statusText,
        percent: state.status === 'downloading' ? percent : state.status === 'ready' ? 100 : null,
        detail:
          state.status === 'downloading'
            ? formatBytesPair(state.downloadedBytes, state.totalBytes)
            : '',
        error: state.status === 'failed' ? state.error : '',
        actions:
          state.status === 'failed'
            ? [
                { id: 'retry' as const, label: t('downloadTasks.retry'), primary: true },
                { id: 'dismiss' as const, label: t('downloadTasks.later') }
              ]
            : []
      }
    })

/** 纯函数版聚合器：输入四类下载源，输出卡片行；便于单测直接覆盖。 */
export const composeDownloadTasks = (params: {
  appUpdate: AppUpdateState
  runtimeState: RuntimeDownloadStateLike
  model: ModelDownloadState
  components: OptionalComponentDownloadState[]
  dismissed: ReadonlySet<string>
}): DownloadTaskView[] => [
  ...buildUpdateTask(params.appUpdate, params.dismissed),
  ...buildRuntimeTask(params.runtimeState),
  ...buildModelTask(params.model, params.dismissed),
  ...buildComponentTasks(params.components, params.dismissed)
]

export function useDownloadTasks() {
  const runtime = useRuntimeStore()
  const componentDownloads = useOptionalComponentDownloads()

  void syncAppUpdateState()

  watch(
    () => componentDownloads.entries.value.map((entry) => ({ id: entry.id, status: entry.status })),
    (entries) => {
      for (const entry of entries) {
        if (entry.status === 'downloading' || entry.status === 'installing') {
          dismissedIds.delete(componentTaskId(entry.id))
        }
      }
    },
    { immediate: true }
  )

  const tasks = computed<DownloadTaskView[]>(() =>
    composeDownloadTasks({
      appUpdate,
      runtimeState: runtime.analysisRuntime.state,
      model: modelDownload,
      components: componentDownloads.entries.value,
      dismissed: dismissedIds
    })
  )

  // 新任务出现、或任务进入“下载完成待安装 / 下载失败待重试”时自动展开一次；
  // 只刷进度不会弹开，用户手动最小化后不会被进度反复打扰。
  const statusSnapshot = new Map<string, DownloadTaskStatus>()
  let snapshotInitialized = false
  watch(
    () => tasks.value.map((task) => ({ id: task.id, status: task.status })),
    (entries) => {
      if (!snapshotInitialized) {
        entries.forEach((entry) => statusSnapshot.set(entry.id, entry.status))
        snapshotInitialized = true
        return
      }
      const shouldExpand = shouldAutoExpandOnTaskChange(statusSnapshot, entries)
      statusSnapshot.clear()
      entries.forEach((entry) => statusSnapshot.set(entry.id, entry.status))
      if (shouldExpand && collapsed.value) expand()
    }
  )

  const activeCount = computed(
    () => tasks.value.filter((task) => task.status !== 'ready' && task.status !== 'latest').length
  )
  const hasTasks = computed(() => tasks.value.length > 0)
  const hasFailed = computed(() => tasks.value.some((task) => task.status === 'failed'))
  /** 真的有字节在动时才转圈；下载完成等待安装、失败等待重试都算静止。 */
  const isBusy = computed(() =>
    tasks.value.some(
      (task) =>
        task.status === 'downloading' || task.status === 'installing' || task.status === 'checking'
    )
  )

  const minimize = () => {
    collapsed.value = true
    try {
      window.localStorage.setItem(COLLAPSED_STORAGE_KEY, '1')
    } catch {
      // 隐私模式下写不进去也不影响收起。
    }
  }

  const expand = () => {
    collapsed.value = false
    try {
      window.localStorage.setItem(COLLAPSED_STORAGE_KEY, '0')
    } catch {
      // 同上。
    }
  }

  const runAction = async (task: DownloadTaskView, actionId: DownloadTaskActionId) => {
    switch (actionId) {
      case 'retry':
        if (task.kind === 'component') {
          await retryComponent(task.id.slice('component:'.length) as OptionalComponentId)
        } else if (task.kind === 'model') {
          await startModelDownload()
        } else if (task.kind === 'update') {
          await startUpdateDownload()
        }
        return
      case 'download-update':
        await startUpdateDownload()
        return
      case 'install-update':
        await installUpdate()
        return
      case 'release-notes':
        await openReleaseNotes()
        return
      case 'manual-download':
        await invoke('app-update:open-manual-download').catch(() => {})
        return
      case 'dismiss':
        dismissTask(task.id)
        return
    }
  }

  return {
    tasks,
    hasTasks,
    hasFailed,
    activeCount,
    isBusy,
    collapsed,
    minimize,
    expand,
    isRetrying: (taskId: string) => retryingIds.has(taskId),
    runAction
  }
}

/** 仅测试使用：清空模块级卡片状态。 */
export const resetDownloadTasksForTests = () => {
  Object.assign(appUpdate, EMPTY_APP_UPDATE_STATE)
  Object.assign(modelDownload, {
    status: 'idle',
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    archiveSize: 0,
    error: '',
    startedInSession: false
  })
  dismissedIds.clear()
  retryingIds.clear()
  openingReleaseNotes = false
  appUpdateSynced = false
  collapsed.value = false
}
