import { createVNode, render } from 'vue'
import type { SetCueRow } from '@shared/setCueSelection'
import { attachAppContext } from '@renderer/utils/appContext'
import SetCueDialog from './SetCueDialog.vue'

export default function showSetCueDialog(rows: SetCueRow[], total: number) {
  return new Promise<Set<number> | null>((resolve) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const vnode = createVNode(SetCueDialog, {
      rows,
      total,
      onFinish: (selection: Set<number> | null) => {
        render(null, host)
        host.remove()
        resolve(selection)
      }
    })
    render(attachAppContext(vnode), host)
  })
}
