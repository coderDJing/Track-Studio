import { afterEach, expect, it, vi } from 'vitest'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { useMusicBrainzDialog } from './useMusicBrainzDialog'

vi.mock('@renderer/stores/runtime', () => ({ useRuntimeStore: () => ({ setting: {} }) }))
vi.mock('@renderer/utils/utils', () => ({ default: {} }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))

afterEach(() => vi.unstubAllGlobals())

async function setup() {
  const invoke = vi.fn()
  const confirmCallback = vi.fn()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  let dialog!: ReturnType<typeof useMusicBrainzDialog>
  await renderToString(
    createSSRApp({
      setup() {
        dialog = useMusicBrainzDialog({
          filePath: '/track.mp3',
          confirmCallback,
          cancelCallback: vi.fn()
        })
        return () => null
      }
    })
  )
  return { dialog, invoke, confirmCallback }
}

const match = { recordingId: 'id', title: 'Track', artist: 'Artist', score: 100, matchedFields: [] }

it('applies the latest selected release even if an earlier detail request finishes last', async () => {
  const { dialog, invoke, confirmCallback } = await setup()
  let finishOld!: (value: unknown) => void
  invoke.mockReturnValueOnce(
    new Promise((resolve) => {
      finishOld = resolve
    })
  )
  const old = dialog.selectMatch({ ...match, releaseId: 'first' })
  invoke.mockResolvedValueOnce({ suggestion: { album: 'Second album' } })
  await dialog.selectMatch({ ...match, releaseId: 'second' })
  finishOld({ suggestion: { title: 'Old title' } })
  await old
  await dialog.handleConfirm()
  expect(confirmCallback).toHaveBeenCalledWith({ payload: { album: 'Second album' } })
})

it('ignores a late error after a fresh search has started', async () => {
  const { dialog, invoke } = await setup()
  let failOld!: (error: Error) => void
  invoke.mockReturnValueOnce(
    new Promise((_resolve, reject) => {
      failOld = reject
    })
  )
  const old = dialog.selectMatch(match)
  dialog.query.title = 'New query'
  invoke.mockResolvedValueOnce([match])
  let finishNew!: (value: unknown) => void
  invoke.mockReturnValueOnce(
    new Promise((resolve) => {
      finishNew = resolve
    })
  )
  await dialog.searchMusicBrainz()
  failOld(new Error('old request failed'))
  await old
  expect(dialog.currentSuggestionError.value).toBe('')
  expect(dialog.currentSuggestionLoading.value).toBe(true)
  expect(dialog.canConfirm.value).toBe(false)
  finishNew({ suggestion: { title: 'New title' } })
  await Promise.resolve()
  expect(dialog.canConfirm.value).toBe(true)
})

it('starts one fingerprint match when activated twice during key verification', async () => {
  const { dialog, invoke } = await setup()
  let verifyKey!: (value: unknown) => void
  invoke.mockReturnValueOnce(
    new Promise((resolve) => {
      verifyKey = resolve
    })
  )
  invoke.mockResolvedValueOnce([])
  const first = dialog.triggerFingerprintMatch()
  const second = dialog.triggerFingerprintMatch()
  expect(invoke.mock.calls.map(([channel]) => channel)).toEqual(['acoustid:getClientKeyStatus'])
  verifyKey({ hasEffectiveKey: true, hasAppKey: true, hasUserKey: true })
  await Promise.all([first, second])
  expect(invoke.mock.calls.map(([channel]) => channel)).toEqual([
    'acoustid:getClientKeyStatus',
    'musicbrainz:acoustidMatch'
  ])
  expect(dialog.state.fingerprintMatching).toBe(false)
})

it('leaves existing artwork alone when there is no suggested cover and requires a selected value', async () => {
  const { dialog, invoke, confirmCallback } = await setup()
  invoke.mockResolvedValueOnce({ suggestion: { title: 'Track', artist: ' ', coverDataUrl: null } })
  await dialog.selectMatch(match)
  expect(dialog.fieldSelections.cover).toBe(false)
  expect(dialog.fieldSelections.artist).toBe(false)
  await dialog.handleConfirm()
  expect(confirmCallback).toHaveBeenCalledWith({ payload: { title: 'Track' } })
  dialog.fieldSelections.title = false
  expect(dialog.canConfirm.value).toBe(false)
  await dialog.handleConfirm()
  expect(confirmCallback).toHaveBeenCalledTimes(1)
  invoke.mockResolvedValueOnce({ suggestion: { coverDataUrl: 'data:image/png;base64,YQ==' } })
  await dialog.selectMatch(match)
  expect(dialog.canConfirm.value).toBe(true)
  await dialog.handleConfirm()
  expect(confirmCallback).toHaveBeenLastCalledWith({
    payload: { coverDataUrl: 'data:image/png;base64,YQ==' }
  })
})

it.each(['blocked', 'rejected'])(
  'keeps the key editable after a %s settings write',
  async (failure) => {
    const { dialog, invoke } = await setup()
    dialog.openAcoustIdPanelManually()
    dialog.acoustIdKeyInput.value = 'example'
    invoke.mockResolvedValueOnce(undefined)
    if (failure === 'blocked') invoke.mockResolvedValueOnce({ blocked: true })
    else invoke.mockRejectedValueOnce(new Error('write failed'))
    await Promise.all([dialog.saveAcoustIdKey(), dialog.saveAcoustIdKey()])
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(dialog.runtime.setting.acoustIdUserKey).toBeUndefined()
    expect(dialog.acoustIdKeyError.value).toBe('metadata.acoustidKeySaveFailed')
    expect(dialog.showAcoustIdPanel.value).toBe(true)
    expect(dialog.acoustIdKeyInput.value).toBe('example')
    await dialog.saveAcoustIdKey()
    expect(invoke).toHaveBeenLastCalledWith('setSetting', { acoustIdUserKey: 'example' })
    expect(dialog.runtime.setting.acoustIdUserKey).toBe('example')
    expect(dialog.showAcoustIdPanel.value).toBe(false)
  }
)

it('shows the validation reason from Electron without writing an invalid key', async () => {
  const { dialog, invoke } = await setup()
  dialog.openAcoustIdPanelManually()
  dialog.acoustIdKeyInput.value = 'example'
  invoke.mockRejectedValueOnce(
    new Error(
      "Error invoking remote method 'acoustid:validateClientKey': Error: ACOUSTID_USER_KEY_INVALID"
    )
  )
  await dialog.saveAcoustIdKey()
  expect(invoke).toHaveBeenCalledTimes(1)
  expect(dialog.acoustIdKeyError.value).toBe('metadata.acoustidKeyInvalid')
  expect(dialog.showAcoustIdPanel.value).toBe(true)
})

it.each([
  ['MUSICBRAINZ_TIMEOUT', 'metadata.musicbrainzTimeout'],
  ['MUSICBRAINZ_RATE_LIMITED', 'metadata.musicbrainzRateLimited'],
  ['MUSICBRAINZ_HTTP_502', 'metadata.musicbrainzUnavailable'],
  ['MUSICBRAINZ_ABORTED', '']
])('distinguishes %s from a completed empty search', async (code, message) => {
  const { dialog, invoke } = await setup()
  dialog.query.title = 'Track'
  invoke.mockRejectedValueOnce(
    new Error(`Error invoking remote method 'musicbrainz:search': Error: ${code}`)
  )
  await dialog.searchMusicBrainz()
  expect(dialog.currentErrorMessage.value).toBe(message)
  expect(dialog.shouldShowEmptyState.value).toBe(false)
  invoke.mockResolvedValueOnce([])
  await dialog.searchMusicBrainz()
  expect(dialog.currentErrorMessage.value).toBe('')
  expect(dialog.shouldShowEmptyState.value).toBe(true)
})

it('does not report an aborted fingerprint lookup as having found no matches', async () => {
  const { dialog, invoke } = await setup()
  invoke.mockResolvedValueOnce({ hasEffectiveKey: true, hasAppKey: true, hasUserKey: true })
  invoke.mockRejectedValueOnce(
    new Error("Error invoking remote method 'musicbrainz:acoustidMatch': Error: ACOUSTID_ABORTED")
  )
  await dialog.triggerFingerprintMatch()
  expect(dialog.state.fingerprintError).toBe('')
  expect(dialog.state.fingerprintHasSearched).toBe(false)
})
