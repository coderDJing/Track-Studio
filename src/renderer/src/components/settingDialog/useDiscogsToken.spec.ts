import { afterEach, expect, it, vi } from 'vitest'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { useDiscogsToken } from './useDiscogsToken'
import { DISCOGS_TOKEN_LOGIN_URL } from '@renderer/utils/discogs'

vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))

afterEach(() => vi.unstubAllGlobals())

async function setup(initial = '') {
  const invoke = vi.fn()
  const send = vi.fn()
  const runtime = { setting: { discogsUserToken: initial } }
  const persist = vi.fn(async (_id, patch) => {
    Object.assign(runtime.setting, patch)
  })
  vi.stubGlobal('window', {
    electron: { ipcRenderer: { invoke, send } }
  })
  let api!: ReturnType<typeof useDiscogsToken>
  await renderToString(
    createSSRApp({
      setup() {
        api = useDiscogsToken(runtime, persist)
        return () => null
      }
    })
  )
  return { api, invoke, persist, runtime, send }
}

it('opens the Discogs login URL that returns to Developer settings', async () => {
  const { api, send } = await setup('')
  api.openDiscogsDeveloperSettings()
  expect(send).toHaveBeenCalledWith('openLocalBrowser', DISCOGS_TOKEN_LOGIN_URL)
  expect(DISCOGS_TOKEN_LOGIN_URL).toContain('/login?redirect=')
  expect(decodeURIComponent(DISCOGS_TOKEN_LOGIN_URL)).toContain('/settings/developers')
})

it('validates a non-empty token before saving', async () => {
  const { api, invoke, persist } = await setup('')
  invoke.mockResolvedValueOnce(undefined)
  api.discogsTokenDraft.value = 'token-value'
  await api.handleDiscogsTokenBlur()
  expect(invoke).toHaveBeenCalledWith('discogs:validateToken', 'token-value')
  expect(persist).toHaveBeenCalledWith('discogsUserToken', { discogsUserToken: 'token-value' })
})

it('does not save when validation fails', async () => {
  const { api, invoke, persist } = await setup('')
  invoke.mockRejectedValueOnce(new Error('DISCOGS_TOKEN_INVALID'))
  api.discogsTokenDraft.value = 'bad'
  await api.handleDiscogsTokenBlur()
  expect(persist).not.toHaveBeenCalled()
  expect(api.discogsTokenErrorText.value).toBe('metadata.discogsTokenInvalid')
})

it('clears the token without validating an empty value', async () => {
  const { api, invoke, persist } = await setup('old')
  api.discogsTokenDraft.value = '   '
  await api.handleDiscogsTokenBlur()
  expect(invoke).not.toHaveBeenCalled()
  expect(persist).toHaveBeenCalledWith('discogsUserToken', { discogsUserToken: '' })
})
