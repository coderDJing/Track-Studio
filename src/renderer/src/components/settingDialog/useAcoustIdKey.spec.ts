import { afterEach, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { useAcoustIdKey } from './useAcoustIdKey'

vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
afterEach(() => vi.unstubAllGlobals())

it.each(['edited', ''])(
  'retains the saved key and allows retrying a failed write of %j',
  async (next) => {
    const runtime = reactive({ setting: { acoustIdUserKey: 'original' } })
    const invoke = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    const persist = vi
      .fn()
      .mockRejectedValueOnce(new Error('write failed'))
      .mockImplementationOnce((_id, changes) => Object.assign(runtime.setting, changes))
    const form = useAcoustIdKey(runtime, persist)
    form.acoustIdKeyDraft.value = next
    expect(runtime.setting.acoustIdUserKey).toBe('original')
    await Promise.all([form.handleAcoustIdKeyBlur(), form.handleAcoustIdKeyBlur()])
    expect(persist).toHaveBeenCalledTimes(1)
    expect(form.acoustIdKeyErrorText.value).toBe('metadata.acoustidKeySaveFailed')
    expect(runtime.setting.acoustIdUserKey).toBe('original')
    expect(form.acoustIdKeyDraft.value).toBe(next)
    await form.handleAcoustIdKeyBlur()
    expect(persist).toHaveBeenLastCalledWith('acoustIdUserKey', { acoustIdUserKey: next })
    expect(runtime.setting.acoustIdUserKey).toBe(next)
    expect(form.acoustIdKeyErrorText.value).toBe('')
    expect(
      invoke.mock.calls.filter(([channel]) => channel === 'acoustid:validateClientKey')
    ).toHaveLength(next ? 2 : 0)
  }
)
