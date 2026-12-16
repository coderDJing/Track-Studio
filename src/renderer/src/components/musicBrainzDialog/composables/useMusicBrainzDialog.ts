import { ref, reactive, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { t } from '@renderer/utils/translate'
import hotkeys from 'hotkeys-js'
import utils from '@renderer/utils/utils'
import {
  ACOUSTID_USER_KEY_LOGIN_URL,
  fetchAcoustIdKeyStatus,
  hasConfiguredAcoustIdUserKey,
  mapAcoustIdClientError
} from '@renderer/utils/acoustid'
import { v4 as uuidV4 } from 'uuid'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type {
  IMusicBrainzMatch,
  IMusicBrainzSuggestionResult,
  IMusicBrainzSearchPayload,
  IMusicBrainzApplyPayload
} from 'src/types/globals'

export type MusicBrainzDialogInitialQuery = {
  title?: string
  artist?: string
  album?: string
  durationSeconds?: number
  isrc?: string
  prefilledFromFilename?: boolean
}

export interface MusicBrainzDialogProps {
  filePath: string
  initialQuery?: MusicBrainzDialogInitialQuery
  confirmCallback: (payload: { payload: IMusicBrainzApplyPayload }) => void
  cancelCallback: () => void
}

type TabKey = 'text' | 'fingerprint'
type FieldKey =
  | 'title'
  | 'artist'
  | 'album'
  | 'albumArtist'
  | 'year'
  | 'genre'
  | 'label'
  | 'isrc'
  | 'trackNo'
  | 'trackTotal'
  | 'discNo'
  | 'discTotal'
type FieldKeyWithCover = FieldKey | 'cover'

type ErrorLike = {
  message?: unknown
}

function matchKey(match: IMusicBrainzMatch) {
  return `${match.recordingId}:${match.releaseId ?? ''}`
}

export function useMusicBrainzDialog(props: MusicBrainzDialogProps) {
  const getErrorMessage = (error: unknown) =>
    error instanceof Error
      ? error.message
      : String((error as ErrorLike | null)?.message || error || '')

  const uuid = uuidV4()
  const runtime = useRuntimeStore()
  const query = reactive({
    title: props.initialQuery?.title || '',
    artist: props.initialQuery?.artist || '',
    album: props.initialQuery?.album || ''
  })
  const durationSeconds = ref<number | undefined>(props.initialQuery?.durationSeconds)
  const localIsrc = computed(() => normalizeIsrcValue(props.initialQuery?.isrc))

  const state = reactive({
    searching: false,
    searchError: '',
    textResults: [] as IMusicBrainzMatch[],
    textHasSearched: false,
    fingerprintResults: [] as IMusicBrainzMatch[],
    fingerprintHasSearched: false,
    suggestionByTab: {
      text: null,
      fingerprint: null
    } as Record<TabKey, IMusicBrainzSuggestionResult | null>,
    suggestionErrorByTab: {
      text: '',
      fingerprint: ''
    } as Record<TabKey, string>,
    suggestionLoadingByTab: {
      text: false,
      fingerprint: false
    } as Record<TabKey, boolean>,
    selectedMatchKeyByTab: {
      text: '',
      fingerprint: ''
    } as Record<TabKey, string>,
    fingerprintMatching: false,
    fingerprintStatus: '',
    fingerprintError: ''
  })

  const suggestionRevision = { text: 0, fingerprint: 0 }
  let disposed = false
  const activeTab = ref<TabKey>('text')
  const showAcoustIdPanel = ref(false)
  const acoustIdKeyInput = ref('')
  const acoustIdKeyError = ref('')
  const savingAcoustIdKey = ref(false)
  const pendingFingerprintAfterKey = ref(false)
  const appKeyAvailable = ref(true)
  const userKeyAvailable = ref(false)
  const acoustIdKeyStatusLoaded = ref(false)
  const hasConfiguredAcoustIdKey = computed(() => hasConfiguredAcoustIdUserKey(runtime.setting))
  const hasAcoustIdKey = computed(() => {
    return (hasConfiguredAcoustIdKey.value || userKeyAvailable.value) && appKeyAvailable.value
  })

  async function refreshAcoustIdKeyStatus(): Promise<boolean> {
    const status = await fetchAcoustIdKeyStatus()
    if (disposed) return false
    appKeyAvailable.value = status.hasAppKey
    userKeyAvailable.value = status.hasUserKey
    acoustIdKeyStatusLoaded.value = true
    return status.hasEffectiveKey
  }

  watch(hasAcoustIdKey, (val) => {
    if (val) {
      showAcoustIdPanel.value = false
      acoustIdKeyInput.value = runtime.setting?.acoustIdUserKey || ''
      acoustIdKeyError.value = ''
    }
  })

  watch(hasConfiguredAcoustIdKey, (val) => {
    if (val) {
      acoustIdKeyStatusLoaded.value = true
    } else {
      void refreshAcoustIdKeyStatus()
    }
  })

  const FIELD_KEYS: readonly FieldKey[] = [
    'title',
    'artist',
    'album',
    'albumArtist',
    'year',
    'genre',
    'label',
    'isrc',
    'trackNo',
    'trackTotal',
    'discNo',
    'discTotal'
  ]
  const FIELD_KEYS_WITH_COVER: FieldKeyWithCover[] = [...FIELD_KEYS, 'cover']
  const fieldMeta: Array<{ key: FieldKeyWithCover; label: string }> = [
    { key: 'title', label: t('metadata.title') },
    { key: 'artist', label: t('metadata.artist') },
    { key: 'album', label: t('metadata.album') },
    { key: 'albumArtist', label: t('metadata.albumArtist') },
    { key: 'year', label: t('metadata.year') },
    { key: 'genre', label: t('metadata.genre') },
    { key: 'label', label: t('metadata.label') },
    { key: 'isrc', label: t('metadata.isrc') },
    { key: 'trackNo', label: t('metadata.trackNo') },
    { key: 'trackTotal', label: t('metadata.trackTotal') },
    { key: 'discNo', label: t('metadata.discNo') },
    { key: 'discTotal', label: t('metadata.discTotal') },
    { key: 'cover', label: t('metadata.cover') }
  ]

  function createDefaultFieldSelections() {
    const defaults: Record<FieldKeyWithCover, boolean> = {} as Record<FieldKeyWithCover, boolean>
    FIELD_KEYS_WITH_COVER.forEach((key) => {
      defaults[key] = true
    })
    return defaults
  }

  const fieldSelections = reactive<Record<FieldKeyWithCover, boolean>>(
    createDefaultFieldSelections()
  )
  const fieldSelectionsCache = reactive<Record<TabKey, Record<FieldKeyWithCover, boolean>>>({
    text: createDefaultFieldSelections(),
    fingerprint: createDefaultFieldSelections()
  })

  const currentSelectedMatchKey = computed(() => state.selectedMatchKeyByTab[activeTab.value])
  const currentSuggestion = computed(() => state.suggestionByTab[activeTab.value])
  const currentSuggestionError = computed(() => state.suggestionErrorByTab[activeTab.value])
  const currentSuggestionLoading = computed(() => state.suggestionLoadingByTab[activeTab.value])
  const canConfirm = computed(
    () =>
      !currentSuggestionLoading.value &&
      FIELD_KEYS_WITH_COVER.some((key) => fieldSelections[key] && hasMusicBrainzValue(key))
  )
  const suggestionCoverDataUrl = computed(() => currentSuggestion.value?.suggestion.coverDataUrl)
  const displayedResults = computed(() =>
    activeTab.value === 'fingerprint' ? state.fingerprintResults : state.textResults
  )
  const isTextTab = computed(() => activeTab.value === 'text')
  const currentErrorMessage = computed(() =>
    activeTab.value === 'text' ? state.searchError : state.fingerprintError
  )
  const shouldShowEmptyState = computed(() => {
    if (activeTab.value === 'text') {
      return (
        !state.searchError &&
        state.textHasSearched &&
        !state.searching &&
        state.textResults.length === 0
      )
    }
    return (
      !state.fingerprintError &&
      state.fingerprintHasSearched &&
      !state.fingerprintMatching &&
      state.fingerprintResults.length === 0
    )
  })
  const hasQueryTextInput = computed(() => {
    return query.title.trim() !== '' || query.artist.trim() !== '' || query.album.trim() !== ''
  })
  const fingerprintStatusText = computed(() => {
    if (!state.fingerprintMatching) return ''
    return state.fingerprintStatus === 'lookup'
      ? t('metadata.musicbrainzFingerprintStatusLookup')
      : t('metadata.musicbrainzFingerprintStatusAnalyzing')
  })

  function formatSeconds(seconds?: number) {
    if (typeof seconds !== 'number' || Number.isNaN(seconds)) return '--:--'
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }

  function mapError(code?: string) {
    if (!code) return t('metadata.musicbrainzGenericError')
    const normalized = code.match(/\b(?:MUSICBRAINZ|ACOUSTID)_[A-Z0-9_]+\b/)?.[0] || ''
    switch (normalized) {
      case 'MUSICBRAINZ_RATE_LIMITED':
        return t('metadata.musicbrainzRateLimited')
      case 'MUSICBRAINZ_UNAVAILABLE':
        return t('metadata.musicbrainzUnavailable')
      case 'MUSICBRAINZ_TIMEOUT':
        return t('metadata.musicbrainzTimeout')
      case 'MUSICBRAINZ_NETWORK':
        return t('metadata.musicbrainzNetworkError')
      case 'MUSICBRAINZ_EMPTY_QUERY':
        return t('metadata.musicbrainzNeedKeyword')
      case 'ACOUSTID_CLIENT_MISSING':
      case 'ACOUSTID_USER_KEY_MISSING':
        return t('metadata.musicbrainzAcoustIdClientMissing')
      case 'ACOUSTID_APP_KEY_MISSING':
        return t('metadata.acoustidAppKeyMissing')
      case 'ACOUSTID_CLIENT_INVALID':
      case 'ACOUSTID_USER_KEY_INVALID':
        return t('metadata.acoustidKeyInvalid')
      case 'ACOUSTID_CHROMAPRINT_UNAVAILABLE':
        return t('metadata.musicbrainzAcoustIdToolMissing')
      case 'ACOUSTID_INVALID_PARAMS':
      case 'ACOUSTID_FILE_NOT_FOUND':
        return t('metadata.musicbrainzAcoustIdFileMissing')
      case 'ACOUSTID_NO_FINGERPRINT':
      case 'ACOUSTID_INVALID_DURATION':
        return t('metadata.musicbrainzAcoustIdAnalysisFailed')
      case 'ACOUSTID_TIMEOUT':
        return t('metadata.musicbrainzAcoustIdTimeout')
      case 'ACOUSTID_RATE_LIMITED':
        return t('metadata.musicbrainzAcoustIdRateLimited')
      case 'ACOUSTID_NETWORK':
        return t('metadata.musicbrainzAcoustIdNetworkError')
      case 'MUSICBRAINZ_ABORTED':
      case 'ACOUSTID_ABORTED':
        return ''
    }
    if (/^MUSICBRAINZ_HTTP_5\d{2}$/.test(normalized)) return t('metadata.musicbrainzUnavailable')
    if (normalized.startsWith('ACOUSTID_HTTP_') || normalized === 'ACOUSTID_LOOKUP_FAILED') {
      return t('metadata.musicbrainzAcoustIdUnavailable')
    }
    return t('metadata.musicbrainzGenericError')
  }

  async function ensureAcoustIdKeyReady(triggerMatch: boolean): Promise<boolean> {
    if (hasAcoustIdKey.value) return true
    if (!acoustIdKeyStatusLoaded.value && (await refreshAcoustIdKeyStatus())) return true
    pendingFingerprintAfterKey.value = triggerMatch
    acoustIdKeyInput.value = runtime.setting?.acoustIdUserKey || ''
    acoustIdKeyError.value = ''
    showAcoustIdPanel.value = true
    return false
  }

  function openAcoustIdPanelManually() {
    pendingFingerprintAfterKey.value = false
    acoustIdKeyInput.value = runtime.setting?.acoustIdUserKey || ''
    acoustIdKeyError.value = ''
    showAcoustIdPanel.value = true
  }

  async function saveAcoustIdKey() {
    if (savingAcoustIdKey.value || disposed) return
    const value = acoustIdKeyInput.value.trim()
    if (!value) {
      acoustIdKeyError.value = t('metadata.acoustidKeyRequired')
      return
    }
    acoustIdKeyError.value = ''
    savingAcoustIdKey.value = true
    try {
      try {
        await window.electron.ipcRenderer.invoke('acoustid:validateClientKey', value)
      } catch (error: unknown) {
        if (!disposed) acoustIdKeyError.value = mapAcoustIdClientError(getErrorMessage(error))
        return
      }
      if (disposed) return
      const setting = JSON.parse(JSON.stringify({ ...runtime.setting, acoustIdUserKey: value }))
      const result = await window.electron.ipcRenderer.invoke('setSetting', setting)
      if (disposed) return
      if (result?.blocked) {
        acoustIdKeyError.value = t('metadata.acoustidKeySaveFailed')
        return
      }
      runtime.setting.acoustIdUserKey = value
      showAcoustIdPanel.value = false
      if (pendingFingerprintAfterKey.value) {
        pendingFingerprintAfterKey.value = false
        await triggerFingerprintMatch()
      }
    } catch {
      if (!disposed) acoustIdKeyError.value = t('metadata.acoustidKeySaveFailed')
    } finally {
      savingAcoustIdKey.value = false
    }
  }

  function cancelAcoustIdSetup() {
    if (savingAcoustIdKey.value) return
    showAcoustIdPanel.value = false
    pendingFingerprintAfterKey.value = false
    acoustIdKeyError.value = ''
  }

  function openAcoustIdRegister() {
    window.electron.ipcRenderer.send('openLocalBrowser', ACOUSTID_USER_KEY_LOGIN_URL)
  }

  async function cancelBackendRequests() {
    try {
      await window.electron.ipcRenderer.invoke('musicbrainz:cancelRequests')
    } catch {}
    try {
      await window.electron.ipcRenderer.invoke('acoustid:cancelRequests')
    } catch {}
  }

  function onTabClick(tab: TabKey) {
    if (activeTab.value === tab) return
    activeTab.value = tab
  }

  function describeMatchedFields(fields: string[]) {
    if (!Array.isArray(fields) || !fields.length) return ''
    const mapping: Record<string, string> = {
      title: t('metadata.title'),
      artist: t('metadata.artist'),
      album: t('metadata.album'),
      duration: t('columns.duration'),
      fingerprint: t('metadata.musicbrainzMatchFingerprint')
    }
    return fields.map((f) => mapping[f] || f).join(' / ')
  }

  function buildSearchPayload(): IMusicBrainzSearchPayload | null {
    const title = query.title.trim()
    const artist = query.artist.trim()
    const album = query.album.trim()
    const duration = durationSeconds.value
    if (!title && !artist && !album) return null
    return {
      filePath: props.filePath,
      title: title || undefined,
      artist: artist || undefined,
      album: album || undefined,
      durationSeconds: duration
    }
  }

  async function searchMusicBrainz() {
    if (state.searching || disposed) return
    const payload = buildSearchPayload()
    if (!payload) {
      state.searchError = t('metadata.musicbrainzNeedKeyword')
      return
    }
    state.searching = true
    state.searchError = ''
    state.textResults = []
    state.textHasSearched = false
    suggestionRevision.text++
    state.selectedMatchKeyByTab.text = ''
    state.suggestionByTab.text = null
    state.suggestionErrorByTab.text = ''
    state.suggestionLoadingByTab.text = false
    try {
      const results = (await window.electron.ipcRenderer.invoke(
        'musicbrainz:search',
        payload
      )) as IMusicBrainzMatch[]
      if (disposed) return
      state.textResults = results
      state.textHasSearched = true
      if (!results.length) return
      selectMatch(results[0], 'text')
    } catch (err: unknown) {
      if (!disposed) state.searchError = mapError(getErrorMessage(err))
    } finally {
      state.searching = false
    }
  }

  async function triggerFingerprintMatch() {
    if (state.fingerprintMatching || disposed) return
    state.fingerprintMatching = true
    let lookupPhaseTimer: ReturnType<typeof setTimeout> | null = null
    try {
      if (!(await ensureAcoustIdKeyReady(true))) {
        if (!disposed) state.fingerprintError = ''
        return
      }
      if (disposed) return
      state.fingerprintError = ''
      pendingFingerprintAfterKey.value = false
      state.fingerprintStatus = 'analyzing'
      state.suggestionByTab.fingerprint = null
      state.suggestionErrorByTab.fingerprint = ''
      state.suggestionLoadingByTab.fingerprint = false
      suggestionRevision.fingerprint++
      state.selectedMatchKeyByTab.fingerprint = ''
      state.fingerprintResults = []
      state.fingerprintHasSearched = false
      lookupPhaseTimer = setTimeout(() => {
        if (!disposed && state.fingerprintMatching) {
          state.fingerprintStatus = 'lookup'
        }
      }, 2000)
      const matches = (await window.electron.ipcRenderer.invoke('musicbrainz:acoustidMatch', {
        filePath: props.filePath,
        durationSeconds: durationSeconds.value
      })) as IMusicBrainzMatch[]
      if (disposed) return
      state.fingerprintResults = matches
      state.fingerprintHasSearched = true
      if (matches.length) {
        await selectMatch(matches[0], 'fingerprint')
      }
    } catch (err: unknown) {
      if (!disposed) state.fingerprintError = mapError(getErrorMessage(err))
    } finally {
      if (lookupPhaseTimer) {
        clearTimeout(lookupPhaseTimer)
      }
      state.fingerprintMatching = false
      state.fingerprintStatus = ''
    }
  }

  async function selectMatch(match: IMusicBrainzMatch, tab: TabKey = activeTab.value) {
    if (disposed) return
    const revision = ++suggestionRevision[tab]
    state.selectedMatchKeyByTab[tab] = matchKey(match)
    state.suggestionLoadingByTab[tab] = true
    state.suggestionErrorByTab[tab] = ''
    state.suggestionByTab[tab] = null
    try {
      const result = (await window.electron.ipcRenderer.invoke('musicbrainz:suggest', {
        recordingId: match.recordingId,
        releaseId: match.releaseId
      })) as IMusicBrainzSuggestionResult
      if (disposed || revision !== suggestionRevision[tab]) return
      state.suggestionByTab[tab] = result
      applyFieldSelectionsForSuggestion(result, tab)
    } catch (err: unknown) {
      if (!disposed && revision === suggestionRevision[tab]) {
        state.suggestionErrorByTab[tab] = mapError(getErrorMessage(err))
      }
    } finally {
      if (!disposed && revision === suggestionRevision[tab])
        state.suggestionLoadingByTab[tab] = false
    }
  }

  function cacheFieldSelections(tab: TabKey) {
    const cache = fieldSelectionsCache[tab]
    FIELD_KEYS_WITH_COVER.forEach((key) => {
      cache[key] = fieldSelections[key]
    })
  }

  function restoreFieldSelections(tab: TabKey) {
    const cache = fieldSelectionsCache[tab]
    FIELD_KEYS_WITH_COVER.forEach((key) => {
      fieldSelections[key] = cache[key]
    })
  }

  function applyFieldSelectionsForSuggestion(
    result: IMusicBrainzSuggestionResult | null,
    tab: TabKey
  ) {
    const cache = fieldSelectionsCache[tab]
    FIELD_KEYS_WITH_COVER.forEach((key) => {
      cache[key] = hasMusicBrainzValue(key, result)
    })
    if (tab === activeTab.value) {
      restoreFieldSelections(tab)
    }
  }

  watch(
    () => activeTab.value,
    (tab, prev) => {
      if (prev) {
        cacheFieldSelections(prev)
      }
      restoreFieldSelections(tab)
      if (tab === 'fingerprint' && !state.fingerprintHasSearched && !state.fingerprintMatching) {
        void triggerFingerprintMatch()
      }
    }
  )

  watch(
    fieldSelections,
    () => {
      cacheFieldSelections(activeTab.value)
    },
    { deep: true }
  )

  function hasIsrcMatch(match: IMusicBrainzMatch) {
    const candidate = normalizeIsrcValue(match.isrc)
    if (!candidate) return false
    const local = localIsrc.value
    return !!local && local === candidate
  }

  function isAcoustIdMatch(match: IMusicBrainzMatch) {
    return match.source === 'acoustid'
  }

  function getMatchSourceLabel(match: IMusicBrainzMatch) {
    return match.source === 'acoustid'
      ? t('metadata.musicbrainzSourceAcoustId')
      : t('metadata.musicbrainzSourceSearch')
  }

  function sourceTagClass(match: IMusicBrainzMatch) {
    return isAcoustIdMatch(match) ? 'tag-source-acoustid' : 'tag-good'
  }

  function hasLowConfidence(match: IMusicBrainzMatch) {
    return !!match.isLowConfidence
  }

  function shouldShowDurationDiff(match: IMusicBrainzMatch) {
    return typeof match.durationDiffSeconds === 'number'
  }

  function durationDiffClass(diff?: number) {
    if (typeof diff !== 'number') return ''
    if (diff <= 2) return 'tag-good'
    if (diff > 6) return 'tag-warn'
    return ''
  }

  function durationDiffText(diff?: number) {
    if (typeof diff !== 'number') return ''
    return t('metadata.musicbrainzDurationDiff', { seconds: diff })
  }

  function hasMusicBrainzValue(key: FieldKeyWithCover, result = currentSuggestion.value) {
    const suggestion = result?.suggestion
    if (!suggestion) return false
    if (key === 'cover') {
      return !!suggestion.coverDataUrl?.trim()
    }
    const value = suggestion[key]
    if (value === undefined || value === null) return false
    if (typeof value === 'string') return value.trim() !== ''
    return true
  }

  function getFieldText(key: FieldKeyWithCover) {
    const suggestion = currentSuggestion.value?.suggestion
    if (!suggestion) return '--'
    if (key === 'cover') {
      if (suggestion.coverDataUrl === undefined) return '--'
      return suggestion.coverDataUrl ? t('metadata.musicbrainzCoverReady') : t('metadata.noCover')
    }
    const value = suggestion[key]
    if (value === undefined || value === null) return '--'
    return typeof value === 'number' ? String(value) : value
  }

  function buildApplyPayload(): IMusicBrainzApplyPayload | null {
    const suggestion = currentSuggestion.value?.suggestion
    if (!suggestion) return null
    const payload: IMusicBrainzApplyPayload = {}
    const assignPayloadValue = <K extends keyof IMusicBrainzApplyPayload>(
      key: K,
      value: IMusicBrainzApplyPayload[K]
    ) => {
      payload[key] = value
    }
    const setString = (key: keyof IMusicBrainzApplyPayload, value?: string | null) => {
      if (value === undefined || value === null || value === '') return
      assignPayloadValue(key, value)
    }
    const applyField = (key: FieldKey, getter: () => string | number | undefined | null) => {
      if (!fieldSelections[key] || !hasMusicBrainzValue(key)) return
      const value = getter()
      if (value === undefined || value === null) return
      if (typeof value === 'number') {
        assignPayloadValue(key, value)
      } else if (typeof value === 'string') {
        setString(key, value)
      }
    }
    applyField('title', () => suggestion.title)
    applyField('artist', () => suggestion.artist)
    applyField('album', () => suggestion.album)
    applyField('albumArtist', () => suggestion.albumArtist)
    applyField('year', () => suggestion.year)
    applyField('genre', () => suggestion.genre)
    applyField('label', () => suggestion.label)
    applyField('isrc', () => suggestion.isrc)
    applyField('trackNo', () => suggestion.trackNo ?? undefined)
    applyField('trackTotal', () => suggestion.trackTotal ?? undefined)
    applyField('discNo', () => suggestion.discNo ?? undefined)
    applyField('discTotal', () => suggestion.discTotal ?? undefined)
    if (fieldSelections.cover && hasMusicBrainzValue('cover')) {
      payload.coverDataUrl = suggestion.coverDataUrl
    }
    return payload
  }

  async function handleConfirm() {
    if (!canConfirm.value) return
    const payload = buildApplyPayload()
    if (!payload) return
    props.confirmCallback({ payload })
  }

  function handleEscape() {
    if (savingAcoustIdKey.value) return
    if (showAcoustIdPanel.value) {
      cancelAcoustIdSetup()
      return
    }
    handleCancel()
  }

  function handleCancel() {
    if (savingAcoustIdKey.value) return
    void cancelBackendRequests()
    props.cancelCallback()
  }

  function autoSearch() {
    const hasInitial =
      (query.title && query.title.trim() !== '') ||
      (query.artist && query.artist.trim() !== '') ||
      (query.album && query.album.trim() !== '')
    if (hasInitial) {
      nextTick(() => searchMusicBrainz())
    }
  }

  function normalizeIsrcValue(value?: string | null) {
    if (typeof value !== 'string') return ''
    const trimmed = value.trim()
    return trimmed === '' ? '' : trimmed.toUpperCase()
  }

  onMounted(() => {
    hotkeys('esc', uuid, (event) => {
      if (event.isComposing || event.keyCode === 229 || event.repeat) return
      event.preventDefault()
      handleEscape()
    })
    hotkeys('enter', uuid, (event) => {
      if (event.isComposing || event.keyCode === 229 || event.repeat) return
      if (showAcoustIdPanel.value || savingAcoustIdKey.value) return
      const target = event.target as HTMLElement | null
      if (
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'INPUT' ||
        target?.tagName === 'BUTTON' ||
        target?.tagName === 'A'
      ) {
        return
      }
      event.preventDefault()
      handleConfirm()
    })
    utils.setHotkeysScpoe(uuid)
    autoSearch()
    void refreshAcoustIdKeyStatus()
  })

  onUnmounted(() => {
    disposed = true
    hotkeys.unbind('esc', uuid)
    hotkeys.unbind('enter', uuid)
    utils.delHotkeysScope(uuid)
    void cancelBackendRequests()
  })

  return {
    queryId: uuid,
    runtime,
    query,
    durationSeconds,
    state,
    activeTab,
    isTextTab,
    showAcoustIdPanel,
    acoustIdKeyInput,
    acoustIdKeyError,
    savingAcoustIdKey,
    hasAcoustIdKey,
    hasQueryTextInput,
    fingerprintStatusText,
    displayedResults,
    currentSelectedMatchKey,
    matchKey,
    currentSuggestion,
    currentSuggestionError,
    currentSuggestionLoading,
    currentErrorMessage,
    shouldShowEmptyState,
    suggestionCoverDataUrl,
    fieldMeta,
    fieldSelections,
    canConfirm,
    searchMusicBrainz,
    triggerFingerprintMatch,
    openAcoustIdPanelManually,
    saveAcoustIdKey,
    cancelAcoustIdSetup,
    openAcoustIdRegister,
    selectMatch,
    hasMusicBrainzValue,
    getFieldText,
    describeMatchedFields,
    shouldShowDurationDiff,
    durationDiffClass,
    durationDiffText,
    hasIsrcMatch,
    hasLowConfidence,
    getMatchSourceLabel,
    sourceTagClass,
    formatSeconds,
    handleConfirm,
    handleCancel,
    handleEscape,
    onTabClick
  }
}
