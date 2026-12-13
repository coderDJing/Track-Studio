// @vitest-environment ./tests/vueClientEnvironment.ts
import { expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { HostNode, renderer, flush, nodes, text } from '../../../../../../tests/vueHost'
import emitter from '@renderer/utils/mitt'
import PioneerRecordings from './PioneerRecordings.vue'

vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/stores/runtime', () => ({
  useRuntimeStore: () => ({ pioneerDeviceLibrary: { selectedSourceRootPath: 'E:/' } })
}))
vi.mock('@renderer/components/bubbleBoxTrigger.vue', () => ({ default: 'span' }))

it.each(['theme-light', 'theme-dark'])(
  'filters, previews and imports the selected recording in %s',
  async (theme) => {
    const row = {
      name: 'REC001.WAV',
      filePath: 'E:/PIONEER REC/REC001.WAV',
      size: 1048576,
      mtimeMs: 12
    }
    const invoke = vi.fn().mockResolvedValueOnce([row]).mockResolvedValueOnce('REC001.wav')
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    const query = ref('')
    const root = new HostNode('root')
    const host = defineComponent({
      setup: () => () => h('div', { class: theme }, [h(PioneerRecordings, { query: query.value })])
    })
    const app = renderer.createApp(host)
    const play = vi.fn()
    emitter.on('waveform-preview:play', play)
    const click = (label: string) => {
      const button = nodes(root).find((node) => node.type === 'button' && text(node) === label)
      if (typeof button?.props.onClick !== 'function') throw new Error(label)
      button.props.onClick()
    }
    try {
      app.mount(root)
      await flush()
      expect(text(root)).toContain('1.0 MiB')
      query.value = 'rec2'
      await flush()
      expect(text(root)).toContain('pioneer.noRecordingMatch')
      query.value = 'rec001'
      await flush()
      click('pioneer.previewRecording')
      expect(play).toHaveBeenCalledWith({
        filePath: row.filePath,
        startPercent: 0,
        streamOnly: true
      })
      emitter.emit('waveform-preview:state', { filePath: row.filePath, active: true })
      await flush()
      expect(text(root)).toContain('pioneer.stopRecording')
      click('pioneer.importRecording')
      await flush()
      expect(invoke).toHaveBeenLastCalledWith(
        'pioneer-device-library:import-recording',
        { rootPath: 'E:/', usbUuid: undefined },
        row
      )
      expect(text(root)).toContain('pioneer.importedRecording')
    } finally {
      app.unmount()
      emitter.off('waveform-preview:play', play)
      vi.unstubAllGlobals()
    }
  }
)
