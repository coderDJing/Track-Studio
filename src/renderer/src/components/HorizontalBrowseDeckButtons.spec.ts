// Run: pnpm exec vitest run src/renderer/src/components/HorizontalBrowseDeckButtons.spec.ts
import { h } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { HostNode, nodes, renderer } from '../../../../tests/vueHost'
import HorizontalBrowseDeckButtons from './HorizontalBrowseDeckButtons.vue'

vi.mock('./bubbleBox.vue', () => ({ default: { render: () => null } }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))

afterEach(() => vi.unstubAllGlobals())

it.each([false, true])('播放键按下即触发，松开不重复，保留键盘激活，disabled=%s', (disabled) => {
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
  const toggle = vi.fn()
  const root = new HostNode('root')
  const app = renderer.createApp({
    render: () =>
      h(HorizontalBrowseDeckButtons, {
        deck: 'bottom',
        playing: false,
        decoding: true,
        disabled,
        onPlayToggle: toggle
      })
  })
  app.mount(root)
  try {
    const play = nodes(root).find((node) => String(node.props.class).includes('deck-button--play'))
    const down = play?.props.onPointerdown
    const click = play?.props.onClick
    if (typeof down !== 'function' || typeof click !== 'function')
      throw new Error('Missing play events')
    down({ button: 2, isPrimary: true })
    down({ button: 0, isPrimary: false })
    expect(toggle).not.toHaveBeenCalled()
    down({ button: 0, isPrimary: true })
    expect(toggle).toHaveBeenCalledTimes(disabled ? 0 : 1)
    click({ detail: 1 })
    expect(toggle).toHaveBeenCalledTimes(disabled ? 0 : 1)
    click({ detail: 0 })
    expect(toggle).toHaveBeenCalledTimes(disabled ? 0 : 2)
  } finally {
    app.unmount()
  }
})
