// Run: pnpm exec vitest run src/renderer/src/components/rightClickMenu.spec.ts
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRenderer, nextTick, reactive, toRaw } from 'vue'
import type { IMenu } from '../../../types/globals'
import RightClickMenu from './rightClickMenu.vue'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event?: { repeat?: boolean }) => unknown>()
}))
vi.mock('hotkeys-js', () => ({
  default: (keys: string, _scope: string, callback: () => unknown) => {
    for (const key of keys.split(',')) mocks.handlers.set(key, callback)
  }
}))
vi.mock('@renderer/stores/runtime', () => ({
  useRuntimeStore: () => reactive({ activeMenuUUID: '' })
}))
vi.mock('@renderer/utils/utils', () => ({
  default: { setHotkeysScpoe: vi.fn(), delHotkeysScope: vi.fn() }
}))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('./bubbleBox.vue', () => ({ default: {} }))
vi.mock('vue', async (importOriginal) => {
  const vue = await importOriginal<typeof import('vue')>()
  return {
    ...vue,
    Transition: vue.defineComponent({
      inheritAttrs: false,
      emits: ['afterLeave'],
      setup:
        (_props, { slots }) =>
        () =>
          slots.default?.()
    })
  }
})

const ownerDocument = { activeElement: null as HostNode | null }
class HostNode {
  props: Record<string, unknown> = {}
  children: HostNode[] = []
  parent: HostNode | null = null
  offsetWidth = 220
  offsetHeight = 120
  constructor(public type: string) {}
  getBoundingClientRect() {
    return { left: 8, top: 43, right: 228, bottom: 163, width: 220, height: 120 }
  }
  scrollIntoView() {}
  ownerDocument = ownerDocument
  focus() {
    ownerDocument.activeElement = this
  }
  contains(node: HostNode): boolean {
    return toRaw(this) === toRaw(node) || this.children.some((child) => child.contains(node))
  }
}
const body = new HostNode('body')
const renderer = createRenderer<HostNode, HostNode>({
  createElement: (type) => new HostNode(type),
  createText: () => new HostNode('#text'),
  createComment: () => new HostNode('#comment'),
  setText: () => {},
  setElementText: (node, text) => {
    node.props.text = text
  },
  patchProp: (node, key, _previous, value) => {
    node.props[key] = value
  },
  parentNode: (node) => node.parent,
  nextSibling: (node) => {
    const siblings = node.parent?.children || []
    return siblings[siblings.indexOf(node) + 1] || null
  },
  insert: (node, parent, anchor) => {
    const old = node.parent?.children
    if (old) old.splice(old.indexOf(node), 1)
    node.parent = parent
    const index = anchor ? parent.children.indexOf(anchor) : -1
    parent.children.splice(index < 0 ? parent.children.length : index, 0, node)
  },
  remove: (node) => {
    const siblings = node.parent?.children
    if (siblings) siblings.splice(siblings.indexOf(node), 1)
  },
  querySelector: () => body
})
const find = (root: HostNode, className: string): HostNode[] => [
  ...(String(root.props.class || '')
    .split(' ')
    .includes(className)
    ? [root]
    : []),
  ...root.children.flatMap((child) => find(child, className))
]
let unmount: (() => void) | undefined
afterEach(() => {
  unmount?.()
  unmount = undefined
  body.children = []
  ownerDocument.activeElement = null
  mocks.handlers.clear()
  vi.unstubAllGlobals()
})

describe.each(['plain', 'reactive'] as const)('context menu with %s items', (kind) => {
  const mount = async (width = 1260) => {
    vi.stubGlobal('HTMLElement', HostNode)
    vi.stubGlobal('window', {
      innerWidth: width,
      innerHeight: 650,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    })
    const items: IMenu[][] = [
      [
        {
          menuName: 'common.menuExport',
          labelKey: 'Parent',
          children: [
            { menuName: 'tracks.exportTracks', labelKey: 'Child 1' },
            { menuName: 'library.exportSetPackage', labelKey: 'Disabled', disabled: true },
            { menuName: 'library.writeToSeratoPlaylist', labelKey: 'Child 2' }
          ]
        },
        {
          menuName: 'common.menuFindMusic',
          labelKey: 'Disabled group',
          disabled: true,
          children: [{ menuName: 'tracks.neteaseSearch', labelKey: 'Unavailable' }]
        },
        { menuName: 'qqMusic.login', labelKey: 'Last' }
      ]
    ]
    const root = new HostNode('root')
    const app = renderer.createApp(RightClickMenu, {
      menuArr: kind === 'reactive' ? reactive(items) : items,
      clickEvent: { clientX: 8, clientY: 43 },
      confirmCallback: vi.fn(),
      cancelCallback: vi.fn()
    })
    app.mount(root)
    unmount = () => app.unmount()
    await nextTick()
    return root
  }

  it('navigates only top-level enabled items with up/down and skips disabled groups', async () => {
    const root = await mount()
    mocks.handlers.get('up')?.()
    await nextTick()
    expect(find(find(root, 'menuButtonOver')[0], 'label')[0]?.props.text).toBe('Last')
    mocks.handlers.get('up')?.()
    await nextTick()
    expect(find(find(root, 'menuButtonOver')[0], 'label')[0]?.props.text).toBe('Parent')
    expect(find(body, 'submenuButton')).toHaveLength(0)
    expect(find(root, 'menuButtonDisabled')).toHaveLength(1)
  })

  it('returns to the parent and can reopen or move to the next root action', async () => {
    const root = await mount()
    mocks.handlers.get('down')?.()
    mocks.handlers.get('right')?.()
    await nextTick()
    expect(find(find(body, 'menuButtonOver')[0], 'label')[0].props.text).toBe('Child 1')
    mocks.handlers.get('left')?.()
    await nextTick()
    expect(find(body, 'submenuButton')).toHaveLength(0)
    expect(find(find(root, 'menuButtonOver')[0], 'label')[0].props.text).toBe('Parent')
    mocks.handlers.get('Enter')?.({})
    mocks.handlers.get('Enter')?.({ repeat: true })
    await nextTick()
    expect(find(body, 'submenuButton')).toHaveLength(3)
    mocks.handlers.get('esc')?.()
    mocks.handlers.get('down')?.()
    await nextTick()
    expect(find(find(root, 'menuButtonOver')[0], 'label')[0].props.text).toBe('Last')
  })

  it('opens a child panel on hover and keeps it open over a child', async () => {
    const root = await mount()
    for (const row of find(root, 'menuButton')) {
      expect(find(row, 'menuIcon')[0]?.children[0]?.props.d).toEqual(expect.any(String))
    }
    const parent = find(root, 'menuButton')[0]
    const hoverParent = parent.props.onMouseover as (event: { stopPropagation: () => void }) => void
    hoverParent({ stopPropagation() {} })
    await nextTick()
    expect(find(body, 'submenuButton')).toHaveLength(3)
    for (const row of find(body, 'submenuButton')) {
      expect(find(row, 'menuIcon')[0]?.children[0]?.props.d).toEqual(expect.any(String))
    }
    const child = find(body, 'submenuButton')[2]
    const hoverChild = child.props.onMouseover as (event: { stopPropagation: () => void }) => void
    hoverChild({ stopPropagation() {} })
    await nextTick()
    expect(find(body, 'submenuButton')).toHaveLength(3)
    expect(find(body, 'menuButtonOver')).toEqual([child])
    expect(find(root, 'menu')[0].props['aria-activedescendant']).toBe(child.props.id)
    expect(parent.props['aria-owns']).toBe(find(body, 'submenu')[0].props.id)
  })

  it('moves keyboard focus into a stacked submenu and returns it to the visible root', async () => {
    const root = await mount(420)
    const main = find(root, 'menu')[0]
    mocks.handlers.get('down')?.()
    mocks.handlers.get('right')?.()
    await nextTick()
    await nextTick()
    await nextTick()
    const childMenu = find(body, 'submenu')[0]
    expect(toRaw(ownerDocument.activeElement) === childMenu).toBe(true)
    expect(childMenu.props['aria-activedescendant']).toBe(find(body, 'submenuButton')[0].props.id)

    mocks.handlers.get('left')?.()
    await nextTick()
    expect(toRaw(ownerDocument.activeElement) === main).toBe(true)
    expect(find(body, 'submenu')).toHaveLength(0)
  })

  it('closes a submenu when its parent scrolls out of the menu viewport', async () => {
    const root = await mount()
    const main = find(root, 'menu')[0]
    const parent = find(root, 'menuButton')[0]
    const hover = parent.props.onMouseover as (event: { stopPropagation: () => void }) => void
    hover({ stopPropagation() {} })
    await nextTick()
    expect(find(body, 'submenu')).toHaveLength(1)

    parent.getBoundingClientRect = () => ({
      left: 8,
      top: 10,
      right: 228,
      bottom: 39,
      width: 220,
      height: 29
    })
    await (main.props.onScrollPassive as () => Promise<void>)()
    await nextTick()
    expect(find(body, 'submenu')).toHaveLength(0)
  })

  it('traverses submenu children only after entering with right/Enter and ignores disabled hover', async () => {
    const root = await mount()
    const disabledRow = find(root, 'menuButton')[1]
    const hoverDisabled = disabledRow.props.onMouseover as (event: {
      stopPropagation: () => void
    }) => void
    hoverDisabled({ stopPropagation() {} })
    await nextTick()
    expect(find(root, 'menuButtonOver')).toHaveLength(0)

    mocks.handlers.get('s')?.()
    await nextTick()
    expect(find(find(root, 'menuButtonOver')[0], 'label')[0]?.props.text).toBe('Parent')
    mocks.handlers.get('right')?.()
    await nextTick()
    expect(find(find(body, 'menuButtonOver')[0], 'label')[0]?.props.text).toBe('Child 1')
    mocks.handlers.get('s')?.()
    await nextTick()
    expect(find(find(body, 'menuButtonOver')[0], 'label')[0]?.props.text).toBe('Child 2')
    mocks.handlers.get('w')?.()
    await nextTick()
    expect(find(find(body, 'menuButtonOver')[0], 'label')[0]?.props.text).toBe('Child 1')
    mocks.handlers.get('Enter')?.({})
    await nextTick()
    expect(find(root, 'menuButton')).toHaveLength(0)
    expect(find(body, 'submenuButton')).toHaveLength(0)
  })
})
