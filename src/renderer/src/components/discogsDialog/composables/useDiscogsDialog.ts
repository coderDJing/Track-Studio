import { ref, reactive, computed, onMounted, onUnmounted } from 'vue'
import { t } from '@renderer/utils/translate'
import hotkeys from 'hotkeys-js'
import utils from '@renderer/utils/utils'
import {
  DISCOGS_TOKEN_LOGIN_URL,
  fetchDiscogsTokenStatus,
  hasConfiguredDiscogsToken,
  mapDiscogsClientError
} from '@renderer/utils/discogs'
import { v4 as uuidV4 } from 'uuid'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type {
  IDiscogsMatch,
  IDiscogsSuggestionResult,
  IMusicBrainzApplyPayload
} from 'src/types/globals'

export type DiscogsDialogInitialQuery = {
  title?: string
  artist?: string
  album?: string
  year?: string
  label?: string
  catalogNumber?: string
  barcode?: string
  prefilledFromFilename?: boolean
}

export interface DiscogsDialogProps {
  filePath: string
  initialQuery?: DiscogsDialogInitialQuery
  confirmCallback: (payload: { payload: IMusicBrainzApplyPayload }) => void
  cancelCallback: () => void
}

type FieldKey =
  | 'title'
  | 'artist'
  | 'album'
  | 'albumArtist'
  | 'year'
  | 'genre'
  | 'label'
  | 'catalogNumber'
  | 'isrc'
  | 'trackNo'
  | 'trackTotal'
  | 'discNo'
  | 'discTotal'
type FieldKeyWithCover = FieldKey | 'cover'

type ErrorLike = { message?: unknown }

function matchKey(match: IDiscogsMatch) {
  return match.releaseId
}

export function useDiscogsDialog(props: DiscogsDialogProps) {
  const getErrorMessage = (error: unknown) =>
    error instanceof Error
      ? error.message
      : String((error as ErrorLike | null)?.message || error || '')

  const uuid = uuidV4()
  const runtime = useRuntimeStore()
  const query = reactive({
    title: props.initialQuery?.title || '',
    artist: props.initialQuery?.artist || '',
    album: props.initialQuery?.album || '',
    year: props.initialQuery?.year || '',
    label: props.initialQuery?.label || '',
    catalogNumber: props.initialQuery?.catalogNumber || '',
    barcode: props.initialQuery?.barcode || ''
  })

  const state = reactive({
    searching: false,
    searchError: '',
    results: [] as IDiscogsMatch[],
    hasSearched: false,
    suggestion: null as IDiscogsSuggestionResult | null,
    suggestionError: '',
    suggestionLoading: false,
    selectedMatchKey: ''
  })

  let suggestionRevision = 0
  const showTokenPanel = ref(false)
  const tokenInput = ref('')
  const tokenError = ref('')
  const savingToken = ref(false)
  const tokenStatusLoaded = ref(false)
  const tokenAvailable = ref(false)
  const hasConfiguredToken = computed(() => hasConfiguredDiscogsToken(runtime.setting))
  const hasToken = computed(() => hasConfiguredToken.value || tokenAvailable.value)

  async function refreshTokenStatus(): Promise<boolean> {
    const status = await fetchDiscogsTokenStatus()
    tokenAvailable.value = status.hasToken
    tokenStatusLoaded.value = true
    return status.hasToken
  }

  const FIELD_KEYS: readonly FieldKey[] = [
    'title',
    'artist',
    'album',
    'albumArtist',
    'year',
    'genre',
    'label',
    'catalogNumber',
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
    { key: 'catalogNumber', label: t('metadata.catalogNumber') },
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

  const canConfirm = computed(
    () =>
      !state.suggestionLoading &&
      FIELD_KEYS_WITH_COVER.some((key) => fieldSelections[key] && hasDiscogsValue(key))
  )
  const suggestionCoverDataUrl = computed(() => state.suggestion?.suggestion.coverDataUrl)
  const hasQueryTextInput = computed(
    () =>
      !!(
        query.catalogNumber.trim() ||
        query.barcode.trim() ||
        query.title.trim() ||
        query.artist.trim() ||
        query.album.trim() ||
        query.label.trim() ||
        query.year.trim()
      )
  )
  const shouldShowEmptyState = computed(
    () => state.hasSearched && !state.searching && state.results.length === 0 && !state.searchError
  )

  function mapSearchError(message: string) {
    if (message.includes('DISCOGS_TOKEN_MISSING')) return t('metadata.discogsTokenRequired')
    if (message.includes('DISCOGS_TOKEN_INVALID')) return t('metadata.discogsTokenInvalid')
    if (message.includes('DISCOGS_EMPTY_QUERY')) return t('metadata.discogsNeedKeyword')
    if (message.includes('DISCOGS_RATE_LIMITED')) return t('metadata.discogsRateLimited')
    if (message.includes('DISCOGS_NETWORK')) return t('metadata.discogsNetwork')
    if (message.includes('DISCOGS_TIMEOUT')) return t('metadata.discogsTimeout')
    return t('metadata.discogsGenericError')
  }

  async function cancelBackendRequests() {
    try {
      await window.electron.ipcRenderer.invoke('discogs:cancelRequests')
    } catch {}
  }

  async function searchDiscogs() {
    if (state.searching) return
    if (!hasToken.value) {
      showTokenPanel.value = true
      state.searchError = t('metadata.discogsTokenRequired')
      return
    }
    if (!hasQueryTextInput.value) {
      state.searchError = t('metadata.discogsNeedKeyword')
      return
    }
    state.searching = true
    state.searchError = ''
    state.results = []
    state.suggestion = null
    state.suggestionError = ''
    state.selectedMatchKey = ''
    suggestionRevision += 1
    try {
      const results = (await window.electron.ipcRenderer.invoke('discogs:search', {
        filePath: props.filePath,
        title: query.title.trim() || undefined,
        artist: query.artist.trim() || undefined,
        album: query.album.trim() || undefined,
        year: query.year.trim() || undefined,
        label: query.label.trim() || undefined,
        catalogNumber: query.catalogNumber.trim() || undefined,
        barcode: query.barcode.trim() || undefined
      })) as IDiscogsMatch[]
      state.results = Array.isArray(results) ? results : []
      state.hasSearched = true
      if (state.results.length) {
        await selectMatch(state.results[0])
      }
    } catch (error) {
      const message = getErrorMessage(error)
      if (message.includes('DISCOGS_TOKEN_MISSING') || message.includes('DISCOGS_TOKEN_INVALID')) {
        showTokenPanel.value = true
      }
      state.searchError = mapSearchError(message)
      state.hasSearched = true
    } finally {
      state.searching = false
    }
  }

  function syncFieldSelections(result: IDiscogsSuggestionResult | null) {
    FIELD_KEYS_WITH_COVER.forEach((key) => {
      fieldSelections[key] = hasDiscogsValue(key, result)
    })
  }

  async function selectMatch(match: IDiscogsMatch) {
    const key = matchKey(match)
    state.selectedMatchKey = key
    const revision = ++suggestionRevision
    state.suggestionLoading = true
    state.suggestionError = ''
    try {
      const suggestion = (await window.electron.ipcRenderer.invoke('discogs:suggest', {
        releaseId: match.releaseId,
        trackTitle: query.title.trim() || undefined
      })) as IDiscogsSuggestionResult
      if (revision !== suggestionRevision) return
      state.suggestion = suggestion
      syncFieldSelections(suggestion)
    } catch (error) {
      if (revision !== suggestionRevision) return
      state.suggestion = null
      syncFieldSelections(null)
      state.suggestionError = mapSearchError(getErrorMessage(error))
    } finally {
      if (revision === suggestionRevision) state.suggestionLoading = false
    }
  }

  function openTokenPanelManually() {
    showTokenPanel.value = true
    tokenInput.value = runtime.setting?.discogsUserToken || ''
    tokenError.value = ''
  }

  function openDiscogsRegister() {
    window.electron.ipcRenderer.send('openLocalBrowser', DISCOGS_TOKEN_LOGIN_URL)
  }

  async function saveToken() {
    if (savingToken.value) return
    const value = tokenInput.value.trim()
    tokenInput.value = value
    tokenError.value = ''
    if (!value) {
      tokenError.value = t('metadata.discogsTokenRequired')
      return
    }
    savingToken.value = true
    try {
      await window.electron.ipcRenderer.invoke('discogs:validateToken', value)
      const setting = JSON.parse(JSON.stringify({ ...runtime.setting, discogsUserToken: value }))
      const result = await window.electron.ipcRenderer.invoke('setSetting', setting)
      if (result === false) {
        tokenError.value = t('metadata.discogsTokenSaveFailed')
        return
      }
      runtime.setting.discogsUserToken = value
      tokenAvailable.value = true
      showTokenPanel.value = false
      await searchDiscogs()
    } catch (error) {
      tokenError.value = mapDiscogsClientError(getErrorMessage(error))
    } finally {
      savingToken.value = false
    }
  }

  function cancelTokenSetup() {
    showTokenPanel.value = false
    tokenError.value = ''
  }

  function hasDiscogsValue(key: FieldKeyWithCover, result = state.suggestion) {
    const suggestion = result?.suggestion
    if (!suggestion) return false
    if (key === 'cover') return !!suggestion.coverDataUrl?.trim()
    const value = suggestion[key]
    if (value === undefined || value === null) return false
    if (typeof value === 'string') return value.trim() !== ''
    return true
  }

  function getFieldText(key: FieldKeyWithCover) {
    const suggestion = state.suggestion?.suggestion
    if (!suggestion) return '--'
    if (key === 'cover') {
      if (suggestion.coverDataUrl === undefined) return '--'
      return suggestion.coverDataUrl ? t('metadata.musicbrainzCoverReady') : t('metadata.noCover')
    }
    const value = suggestion[key]
    if (value === undefined || value === null) return '--'
    return typeof value === 'number' ? String(value) : value
  }

  function describeMatchedFields(match: IDiscogsMatch) {
    if (!match.matchedFields?.length) return ''
    return match.matchedFields
      .map((field) => {
        if (field === 'catalogNumber') return t('metadata.catalogNumber')
        if (field === 'barcode') return t('metadata.barcode')
        return t(`metadata.${field}`)
      })
      .join(' · ')
  }

  function buildApplyPayload(): IMusicBrainzApplyPayload | null {
    const suggestion = state.suggestion?.suggestion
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
      if (!fieldSelections[key] || !hasDiscogsValue(key)) return
      const value = getter()
      if (value === undefined || value === null) return
      if (typeof value === 'number') assignPayloadValue(key, value)
      else if (typeof value === 'string') setString(key, value)
    }
    applyField('title', () => suggestion.title)
    applyField('artist', () => suggestion.artist)
    applyField('album', () => suggestion.album)
    applyField('albumArtist', () => suggestion.albumArtist)
    applyField('year', () => suggestion.year)
    applyField('genre', () => suggestion.genre)
    applyField('label', () => suggestion.label)
    applyField('catalogNumber', () => suggestion.catalogNumber)
    applyField('isrc', () => suggestion.isrc)
    applyField('trackNo', () => suggestion.trackNo ?? undefined)
    applyField('trackTotal', () => suggestion.trackTotal ?? undefined)
    applyField('discNo', () => suggestion.discNo ?? undefined)
    applyField('discTotal', () => suggestion.discTotal ?? undefined)
    if (fieldSelections.cover && hasDiscogsValue('cover')) {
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

  function handleCancel() {
    void cancelBackendRequests()
    props.cancelCallback()
  }

  function autoSearch() {
    if (!hasQueryTextInput.value) return
    if (!hasToken.value) {
      showTokenPanel.value = true
      return
    }
    void searchDiscogs()
  }

  onMounted(() => {
    hotkeys('esc', uuid, (event) => {
      event.preventDefault()
      handleCancel()
    })
    hotkeys('enter', uuid, (event) => {
      if (event.isComposing || event.keyCode === 229) return
      const target = event.target as HTMLElement | null
      if (target?.closest('textarea, input, button, a, select, [role="button"], [role="checkbox"]'))
        return
      event.preventDefault()
      handleConfirm()
    })
    utils.setHotkeysScpoe(uuid)
    void refreshTokenStatus().then((ok) => {
      if (ok) autoSearch()
    })
  })

  onUnmounted(() => {
    hotkeys.unbind('esc', uuid)
    hotkeys.unbind('enter', uuid)
    utils.delHotkeysScope(uuid)
    void cancelBackendRequests()
  })

  return {
    queryId: uuid,
    query,
    state,
    showTokenPanel,
    tokenInput,
    tokenError,
    savingToken,
    hasToken,
    hasQueryTextInput,
    shouldShowEmptyState,
    suggestionCoverDataUrl,
    fieldMeta,
    fieldSelections,
    canConfirm,
    matchKey,
    searchDiscogs,
    selectMatch,
    openTokenPanelManually,
    saveToken,
    cancelTokenSetup,
    openDiscogsRegister,
    hasDiscogsValue,
    getFieldText,
    describeMatchedFields,
    handleConfirm,
    handleCancel
  }
}
