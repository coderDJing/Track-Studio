import { expect, it } from 'vitest'
import { DISCOGS_DEVELOPER_SETTINGS_URL, DISCOGS_TOKEN_LOGIN_URL } from './discogs'

it('builds a login URL that returns to Developer settings after sign-in', () => {
  expect(DISCOGS_DEVELOPER_SETTINGS_URL).toBe('https://www.discogs.com/settings/developers')
  expect(DISCOGS_TOKEN_LOGIN_URL.startsWith('https://www.discogs.com/login?redirect=')).toBe(true)
  const redirect = decodeURIComponent(DISCOGS_TOKEN_LOGIN_URL.split('redirect=')[1] || '')
  expect(redirect).toBe(DISCOGS_DEVELOPER_SETTINGS_URL)
})
