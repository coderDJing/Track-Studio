import { createVNode, ref, render, watch } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { createSetItemLocator } from '@renderer/utils/setItemLocator'
import { attachAppContext } from '@renderer/utils/appContext'
import SetPreflightDialog from './SetPreflightDialog.vue'

const sessions = new Map<string, () => void>()
export function openSetPreflight(uuid: string, name: string) {
  const existing = sessions.get(uuid)
  if (existing) {
    existing()
    return
  }
  const runtime = useRuntimeStore()
  const visible = ref(true)
  let locate = createSetItemLocator()
  const host = document.createElement('div')
  document.body.appendChild(host)
  function dispose() {
    stop()
    sessions.delete(uuid)
    render(null, host)
    host.remove()
  }
  const stop = watch(() => runtime.libraryTree.uuid, dispose)
  sessions.set(uuid, () => {
    locate = createSetItemLocator()
    visible.value = true
  })
  const vnode = createVNode(SetPreflightDialog, {
    uuid,
    name,
    visible,
    onClose: dispose,
    onHide: () => {
      visible.value = false
    },
    onLocate: (id: string) => {
      visible.value = false
      void locate(uuid, id)
    }
  })
  render(attachAppContext(vnode), host)
}
