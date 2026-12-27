// pnpm exec vitest run src/renderer/src/pages/modules/librarySelectArea/usbCompatibility/media
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, markRaw, ref } from 'vue'
import type { Catalog, CatalogTrack } from '@shared/usbCompatibilityCatalog'
import {
  HostNode,
  renderer,
  nodes,
  flush,
  text,
  teleportBody
} from '../../../../../../../../tests/vueHost'
import emitter from '@renderer/utils/mitt'
import CompatibilityPlayer from './CompatibilityPlayer.vue'
import CompatibilityImport from './CompatibilityImport.vue'

markRaw(HostNode.prototype)
const mock = vi.hoisted(() => ({ resolve: vi.fn(), copy: vi.fn() }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/i18n', () => ({ i18n: { global: { locale: { value: 'zh-CN' } } } }))
vi.mock('@renderer/components/bubbleBoxTrigger.vue', () => ({ default: 'span' }))
vi.mock('@renderer/components/WindowVolumeDial.vue', () => ({ default: 'dial' }))
vi.mock('@renderer/components/DialogActionFooter.vue', () => ({ default: 'footer' }))
vi.mock('@renderer/components/selectSongListDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/composables/useConfirmDialogPresence', () => ({
  useConfirmDialogPresence: () => ({ setting: { platform: 'win32' } })
}))
vi.mock('@renderer/composables/useDialogFocus', () => ({
  useScopedDialogFocus: () => ({
    titleId: 'compatibility',
    keepTabInDialog: vi.fn(),
    handleEscape: vi.fn()
  })
}))
vi.mock('@renderer/utils/libraryUtils', () => ({ default: {} }))
vi.mock('./copyToSets', () => ({
  resolveSelection: mock.resolve,
  importToSets: mock.copy,
  groupTitle: () => 'Local'
}))

const row: CatalogTrack = {
  id: 'song',
  title: 'One',
  artist: 'Two',
  path: 'Contents/one.aiff',
  entries: { deviceLibrary: { trackId: 2 } }
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it.each(['theme-light', 'theme-dark'])(
  'previews and reveals tracks without issuing cleanup probes in %s',
  async (theme) => {
    const root = new HostNode('root')
    const send = vi.fn(),
      invoke = vi.fn(),
      play = vi.fn(),
      stop = vi.fn()
    const track = ref(row)
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke, send } } })
    const app = renderer.createApp(
      defineComponent({
        setup: () => () =>
          h('div', { class: theme }, [
            h(CompatibilityPlayer, { track: track.value, runId: 'r', rootPath: 'X:/' })
          ])
      })
    )
    emitter.on('waveform-preview:play', play)
    emitter.on('waveform-preview:stop', stop)
    try {
      app.mount(root)
      await flush()
      const id = {
        filePath: 'X:/Contents/one.aiff',
        sourceSongListUUID: 'usb-cleanup:compatibility-r'
      }
      expect(play).toHaveBeenCalledWith({ ...id, startPercent: 0 })
      expect(invoke).not.toHaveBeenCalled()
      expect(text(root)).toContain('One')
      expect(nodes(root).some((node) => node.props['aria-label'] === 'player.next')).toBe(false)
      const locate = nodes(root).find((node) => node.props.title === 'tracks.showInFileExplorer')
        ?.props.onClick
      if (typeof locate !== 'function') throw new Error('missing locate')
      locate()
      expect(send).toHaveBeenCalledWith('show-item-in-folder', id.filePath)
      emitter.emit('waveform-preview:state', { ...id, active: true })
      track.value = { ...row, id: 'b', path: 'Contents/b.wav' }
      await flush()
      expect(play).toHaveBeenLastCalledWith({
        ...id,
        filePath: 'X:/Contents/b.wav',
        startPercent: 0
      })
      expect(stop).toHaveBeenCalledOnce()
      track.value = { ...row, id: 'escape', path: '../escape.wav' }
      await flush()
      expect(play).toHaveBeenCalledTimes(2)
    } finally {
      app.unmount()
      emitter.off('waveform-preview:play', play)
      emitter.off('waveform-preview:stop', stop)
    }
  }
)

it.each(['theme-light', 'theme-dark'])(
  'withholds import until both-catalog choice and shows bytes in %s',
  async (theme) => {
    const catalog: Catalog = {
      errors: [],
      tracks: [row],
      playlists: [],
      differences: [],
      libraries: ['deviceLibrary', 'oneLibrary']
    }
    mock.resolve.mockResolvedValue([
      {
        id: 'song',
        deviceLibrary: { filePath: 'X:/one.aiff' },
        oneLibrary: { filePath: 'X:/one.aiff' },
        bytes: 2048,
        comparison: 'different'
      }
    ])
    mock.copy.mockResolvedValue(undefined)
    const root = new HostNode('root')
    teleportBody.props.class = theme
    const app = renderer.createApp(CompatibilityImport, {
      runId: 'scan',
      ids: ['song'],
      rootPath: 'X:/',
      catalog
    })
    app.directive('dialog-drag', {})
    try {
      app.mount(root)
      await flush()
      const footer = () => nodes(teleportBody).find((node) => node.type === 'footer')?.props
      expect(footer()?.actionDisabled ?? footer()?.['action-disabled']).toBe(true)
      expect(mock.copy).not.toHaveBeenCalled()
      const click = nodes(teleportBody).find(
        (node) => node.type === 'button' && text(node) === '分别保留两套'
      )?.props.onClick
      if (typeof click !== 'function') throw new Error('missing editions')
      click()
      await flush()
      expect(text(teleportBody)).toContain('4.0 KB')
      const submit = footer()?.onConfirm
      if (typeof submit !== 'function') throw new Error('missing confirmation')
      await submit()
      await flush()
      expect(mock.copy).toHaveBeenCalledOnce()
      expect(mock.copy.mock.calls[0][0].groups).toHaveLength(2)
      expect(text(teleportBody)).toContain('已完成本地导入')
    } finally {
      app.unmount()
      delete teleportBody.props.class
    }
  }
)
