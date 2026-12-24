// Run: pnpm exec vitest run src/renderer/src/components/trackReanalysisDialog.spec.ts
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRenderer, defineComponent, h, nextTick, ref } from 'vue'
import { DEFAULT_TRACK_REANALYSIS_SELECTION } from '@shared/trackReanalysisSelection'
import type { AnalysisConcurrencyMode } from '@shared/analysisConcurrencyMode'
import TrackReanalysisDialog from './trackReanalysisDialog.vue'

vi.mock('hotkeys-js', () => ({ default: vi.fn() }))
vi.mock('@renderer/stores/runtime', () => ({
  useRuntimeStore: () => ({ openConfirmDialogCount: 0, analysisRuntime: { available: true } })
}))
const runtimeGateMock = vi.hoisted(() => ({ ensure: vi.fn(async () => true) }))
vi.mock('@renderer/utils/trackReanalysisRuntimeGate', () => ({
  ensureAnalysisRuntimeForTrackReanalysis: runtimeGateMock.ensure,
  showTrackReanalysisRuntimeBlockedHint: vi.fn()
}))
vi.mock('@renderer/utils/utils', () => ({
  default: { setHotkeysScpoe: vi.fn(), delHotkeysScope: vi.fn() }
}))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/utils/analysisBpmRangeUi', () => ({ buildAnalysisBpmRangeOptions: () => [] }))
vi.mock('@renderer/composables/useDialogTransition', () => ({
  useDialogTransition: () => ({
    dialogVisible: ref(true),
    closeWithAnimation: (callback: () => void) => callback()
  })
}))
vi.mock('./BaseSelect.vue', () => ({ default: defineComponent(() => () => h('select')) }))
vi.mock('./bubbleBoxTrigger.vue', () => ({
  default: defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        h('div', slots.default?.())
  })
}))
vi.mock('./singleCheckbox.vue', () => ({
  default: defineComponent({
    props: { id: String, modelValue: Boolean, disabled: Boolean },
    emits: ['update:modelValue'],
    setup:
      (props, { emit }) =>
      () =>
        h('button', {
          id: props.id,
          checked: props.modelValue,
          disabled: props.disabled,
          onClick: () => {
            if (!props.disabled) emit('update:modelValue', !props.modelValue)
          }
        })
  })
}))

class HostNode {
  props: Record<string, unknown> = {}
  children: HostNode[] = []
  parent: HostNode | null = null
  constructor(public type: string) {}
}
const renderer = createRenderer<HostNode, HostNode>({
  createElement: (type) => new HostNode(type),
  createText: (text) => Object.assign(new HostNode('#text'), { props: { text } }),
  createComment: () => new HostNode('#comment'),
  setText: (node, text) => {
    node.props.text = text
  },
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
  }
})
const find = (node: HostNode, predicate: (node: HostNode) => boolean): HostNode | undefined => {
  if (predicate(node)) return node
  for (const child of node.children) {
    const result = find(child, predicate)
    if (result) return result
  }
}
let unmount: (() => void) | undefined
afterEach(() => {
  unmount?.()
})

const mount = async (
  canSelectStructureAlone: boolean,
  options: {
    initialGridMode?: 'normal' | 'dynamic'
    initialConcurrencyMode?: AnalysisConcurrencyMode
    purpose?: 'missing' | 'reanalysis'
  } = {}
) => {
  const root = new HostNode('root')
  const confirmCallback = vi.fn()
  const cancelCallback = vi.fn()
  const app = renderer.createApp(TrackReanalysisDialog, {
    count: 50,
    initialSelection: { ...DEFAULT_TRACK_REANALYSIS_SELECTION },
    canSelectStructureAlone,
    ...options,
    confirmCallback,
    cancelCallback
  })
  app.directive('dialog-drag', {})
  app.mount(root)
  unmount = () => app.unmount()
  await nextTick()
  const checkbox = (name: string) => {
    const node = find(root, (node) => node.props.id === `reanalysis-option-${name}`)
    if (!node) throw new Error(`Missing checkbox: ${name}`)
    return node
  }
  const click = async (node: HostNode | undefined) => {
    if (!node) throw new Error('Missing button')
    await (node.props.onClick as (() => unknown) | undefined)?.()
    await nextTick()
  }
  const button = (text: string) =>
    find(
      root,
      (node) =>
        node.type !== '#text' &&
        (String(node.props.text).includes(text) ||
          node.children.some(
            (child) => child.type === '#text' && String(child.props.text).includes(text)
          ))
    )
  const radio = (mode: AnalysisConcurrencyMode) => {
    const node = find(root, (node) => node.props.type === 'radio' && node.props.value === mode)
    if (!node) throw new Error('Missing analysis mode radio')
    return node
  }
  return { checkbox, click, button, radio, confirmCallback, cancelCallback }
}

describe.each([true, false])('track reanalysis dialog with existing grid: %s', (hasGrid) => {
  it('取消 Key 和波形后仍能取消弹窗', async () => {
    const dialog = await mount(hasGrid)
    await dialog.click(dialog.checkbox('key'))
    await dialog.click(dialog.checkbox('waveform'))
    expect(dialog.checkbox('key').props.checked).toBe(false)
    expect(dialog.checkbox('waveform').props.checked).toBe(false)
    await dialog.click(dialog.button('common.cancel'))
    expect(dialog.cancelCallback).toHaveBeenCalledOnce()
    expect(dialog.confirmCallback).not.toHaveBeenCalled()
  })

  it('连续切换所有选项后仍能开始分析，依赖网格正确锁定和解锁', async () => {
    const dialog = await mount(hasGrid)
    await dialog.click(dialog.checkbox('key'))
    await dialog.click(dialog.checkbox('waveform'))
    await dialog.click(dialog.checkbox('energy'))
    expect(dialog.checkbox('beat-grid').props.disabled).toBe(!hasGrid)
    await dialog.click(dialog.checkbox('structure'))
    expect(dialog.checkbox('beat-grid').props.disabled).toBe(false)
    await dialog.click(dialog.checkbox('beat-grid'))
    expect(dialog.checkbox('beat-grid').props.checked).toBe(false)
    expect(dialog.button('tracks.analysisStart')?.props.disabled).toBe(true)
    await dialog.click(dialog.checkbox('structure'))
    expect(dialog.checkbox('beat-grid').props.checked).toBe(!hasGrid)
    await dialog.click(dialog.checkbox('energy'))
    expect(dialog.checkbox('beat-grid').props.checked).toBe(true)
    expect(dialog.checkbox('beat-grid').props.disabled).toBe(true)
    await dialog.click(dialog.button('tracks.analysisStart'))
    expect(dialog.confirmCallback).toHaveBeenCalledWith({
      selection: { key: false, waveform: false, energy: true, structure: true, beatGrid: true },
      analysisBpmRangeId: expect.any(String),
      analysisGridMode: 'normal',
      analysisConcurrencyMode: 'smooth'
    })
  })

  it('把弹窗选择的网格模式原样提交给重新分析调用', async () => {
    const dialog = await mount(hasGrid, { initialGridMode: 'dynamic' })
    expect(dialog.button('tracks.analysisDynamicConcurrencyHint')).toBeDefined()
    await dialog.click(dialog.button('tracks.analysisStart'))
    expect(dialog.confirmCallback).toHaveBeenCalledWith(
      expect.objectContaining({ analysisGridMode: 'dynamic' })
    )
  })
})

describe.each(['missing', 'reanalysis'] as const)('analysis mode in %s dialog', (purpose) => {
  it('切换 Dynamic 并发偏好时同步更新提示和提交值', async () => {
    const dialog = await mount(true, { purpose, initialGridMode: 'dynamic' })
    expect(dialog.button('tracks.analysisDynamicConcurrencyHint')).toBeDefined()
    const change = dialog.radio('performance').props.onChange
    if (typeof change !== 'function') throw new Error('Missing radio change handler')
    change({ currentTarget: null })
    await nextTick()
    expect(dialog.button('tracks.analysisPerformanceHint')).toBeDefined()
    expect(dialog.button('tracks.analysisDynamicConcurrencyHint')).toBeUndefined()
    await dialog.click(dialog.button('tracks.analysisStart'))
    expect(dialog.confirmCallback).toHaveBeenCalledWith(
      expect.objectContaining({
        analysisGridMode: 'dynamic',
        analysisConcurrencyMode: 'performance'
      })
    )
  })

  it('可以选择性能优先，取消网格和调性后仍提交该偏好', async () => {
    const dialog = await mount(true, { purpose })
    expect(dialog.radio('smooth').props.checked).toBe(true)
    const change = dialog.radio('performance').props.onChange
    if (typeof change !== 'function') throw new Error('Missing radio change handler')
    change({ currentTarget: null })
    await nextTick()
    expect(dialog.radio('performance').props.checked).toBe(true)
    expect(dialog.button('tracks.analysisPerformanceHint')).toBeDefined()
    await dialog.click(dialog.checkbox('energy'))
    await dialog.click(dialog.checkbox('beat-grid'))
    await dialog.click(dialog.checkbox('key'))
    await dialog.click(dialog.button('tracks.analysisStart'))
    expect(dialog.confirmCallback).toHaveBeenCalledWith(
      expect.objectContaining({ analysisConcurrencyMode: 'performance' })
    )
  })

  it('打开时恢复上次的性能偏好，取消不提交', async () => {
    const dialog = await mount(true, { purpose, initialConcurrencyMode: 'performance' })
    expect(dialog.radio('performance').props.checked).toBe(true)
    await dialog.click(dialog.button('common.cancel'))
    expect(dialog.confirmCallback).not.toHaveBeenCalled()
  })
})

describe('track reanalysis dialog runtime gate', () => {
  afterEach(() => {
    runtimeGateMock.ensure.mockReset()
    runtimeGateMock.ensure.mockImplementation(async () => true)
  })

  it('运行时未就绪时给出反馈且不提交、不关弹窗', async () => {
    runtimeGateMock.ensure.mockResolvedValueOnce(false)
    const dialog = await mount(true)
    await dialog.click(dialog.button('tracks.analysisStart'))
    expect(runtimeGateMock.ensure).toHaveBeenCalledOnce()
    expect(dialog.confirmCallback).not.toHaveBeenCalled()
    expect(dialog.cancelCallback).not.toHaveBeenCalled()
    expect(dialog.checkbox('beat-grid').props.checked).toBe(true)
  })

  it('门禁等待期间的重复确认只提交一次', async () => {
    let release: (ready: boolean) => void = () => {}
    runtimeGateMock.ensure.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (release = resolve))
    )
    const dialog = await mount(true)
    const onClick = dialog.button('tracks.analysisStart')?.props.onClick as
      (() => Promise<void>) | undefined
    if (!onClick) throw new Error('Missing start button handler')
    const pending = onClick()
    await nextTick()
    expect(dialog.radio('performance').props.disabled).toBe(true)
    // 第二次点击必须立刻返回，不能排队等第一次的门禁结果。
    await onClick()
    release(true)
    await pending
    await nextTick()
    expect(runtimeGateMock.ensure).toHaveBeenCalledOnce()
    expect(dialog.confirmCallback).toHaveBeenCalledOnce()
  })
})
