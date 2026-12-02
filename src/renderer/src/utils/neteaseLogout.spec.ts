import { expect, it, vi } from 'vitest'
import confirm from '@renderer/components/confirmDialog'
import { invoke } from './neteaseIpc'
import { logoutNetease, neteaseLoggedIn } from './neteaseActions'

vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('./neteaseIpc', () => ({ invoke: vi.fn() }))

it('preserves the NetEase session when logout is cancelled', async () => {
  vi.mocked(confirm).mockResolvedValue('cancel')
  neteaseLoggedIn.value = true
  try {
    await logoutNetease()
    expect(invoke).not.toHaveBeenCalled()
    expect(neteaseLoggedIn.value).toBe(true)
  } finally {
    neteaseLoggedIn.value = null
  }
})
