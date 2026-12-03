// Run: pnpm exec vitest run src/renderer/src/components/TagFilterPicker.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import { flush, HostNode, nodes, renderer, text } from '../../../../tests/vueHost'
import TagFilterPicker from './TagFilterPicker.vue'
import { playerTagCatalog } from '@renderer/composables/playerTags'

vi.mock('@renderer/utils/translate', () => ({
  t: (key: string, params?: { name: string }) => [key, params?.name].filter(Boolean).join(' ')
}))

afterEach(() => {
  vi.unstubAllGlobals()
  playerTagCatalog.value = []
})

it('keeps a saved tag while loading and after failure, and marks it deleted only after a successful retry', async () => {
  let fail!: (error: Error) => void
  const invoke = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject
        })
    )
    .mockResolvedValueOnce({ tags: [], groups: [] })
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  const root = new HostNode('root')
  const app = renderer.createApp(TagFilterPicker, { selected: [{ id: 'one', name: 'House' }] })
  app.mount(root)
  try {
    expect(text(root)).toContain('common.loading')
    expect(text(root)).toContain('House')
    expect(text(root)).not.toMatch(/emptyCatalog|deletedFilterTag/)
    fail(new Error('read failed'))
    await flush()
    expect(text(root)).toContain('read failed')
    expect(text(root)).not.toMatch(/emptyCatalog|deletedFilterTag/)
    const retry = nodes(root).find((n) => n.type === 'button')?.props.onClick
    if (typeof retry !== 'function') throw new Error('Missing retry button')
    await retry()
    await flush()
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(text(root)).toContain('myTags.deletedFilterTag House')
    expect(text(root)).not.toContain('read failed')
  } finally {
    app.unmount()
  }
})
