import { createVNode, render } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { attachAppContext } from '@renderer/utils/appContext'
import CueTemplateEditor from './CueTemplateEditor.vue'

export function openCueTemplateEditor(options: { songs: ISongInfo[]; templateId: string }) {
  return new Promise<string | null>((resolve) => {
    const container = document.createElement('div')
    let selected: string | null = null
    document.body.appendChild(container)
    const vnode = createVNode(CueTemplateEditor, {
      ...options,
      onSaved: (id: string) => {
        selected = id
      },
      onClose: () => {
        render(null, container)
        container.remove()
        resolve(selected)
      }
    })
    attachAppContext(vnode)
    render(vnode, container)
  })
}
