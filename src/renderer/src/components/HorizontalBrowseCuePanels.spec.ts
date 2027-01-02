// Run: pnpm exec vitest run src/renderer/src/components/HorizontalBrowseCuePanels.spec.ts
import { defineComponent, h, nextTick, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { HostNode, nodes, renderer } from '../../../../tests/vueHost'
import HorizontalBrowseCuePanels from './HorizontalBrowseCuePanels.vue'

vi.mock('./bubbleBox.vue', () => ({ default: { render: () => null } }))
vi.mock('./HorizontalBrowseCuePreview.vue', () => ({ default: { render: () => null } }))
vi.mock('@renderer/composables/horizontalBrowse/useDeckCuePreview', () => ({
  deckCuePreviewsKey: Symbol('previews')
}))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('overlayscrollbars-vue', () => ({
  OverlayScrollbarsComponent: defineComponent({
    setup:
      (_, { slots }) =>
      () =>
        h('div', slots.default?.())
  })
}))

it('switches Active Loop without recalling, deleting, or enabling ordinary cues and Engine slots', async () => {
  const root = new HostNode('root')
  const active = ref(false)
  const recalled = vi.fn()
  const removed = vi.fn()
  const update = vi.fn((payload: { activeLoop: boolean }) => {
    active.value = payload.activeLoop
  })
  const loop = { sec: 10, isLoop: true, loopEndSec: 12 }
  const app = renderer.createApp({
    render: () =>
      h(HorizontalBrowseCuePanels, {
        topMode: 'memory',
        bottomMode: 'memory',
        topMemoryCues: [{ sec: 10 }, { ...loop, activeLoop: active.value }],
        bottomMemoryCues: [loop, { ...loop, engineCue: { kind: 'saved-loop', slot: 0 } }],
        bottomMemoryCueEditable: false,
        onMemorycueActive: update,
        onMemorycuePress: recalled,
        onMemorycueDelete: removed
      })
  })
  app.mount(root)
  try {
    const buttons = () =>
      nodes(root).filter((node) => node.props.class === 'cue-panel__active-loop')
    expect(buttons()).toHaveLength(2)
    expect(buttons()[0].props['aria-pressed']).toBe(false)
    expect(buttons()[1].props.disabled).toBe(true)
    const click = buttons()[0].props.onClick
    if (typeof click !== 'function') throw new Error('Missing Active Loop button')
    click({ stopPropagation: vi.fn() })
    await nextTick()
    expect(update).toHaveBeenCalledWith({ deck: 'top', sec: 10, loopEndSec: 12, activeLoop: true })
    expect(buttons()[0].props['aria-pressed']).toBe(true)
    expect(buttons()[0].props['aria-label']).toContain('horizontalBrowse.disableActiveLoop')
    expect(recalled).not.toHaveBeenCalled()
    expect(removed).not.toHaveBeenCalled()
  } finally {
    app.unmount()
  }
})
