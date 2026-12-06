import { createVNode, render } from 'vue'
import rightClickMenu from './rightClickMenu.vue'
import { attachAppContext } from '@renderer/utils/appContext'
import { IMenu } from 'src/types/globals'

interface IArgs {
  menuArr: IMenu[][]
  fitContent?: boolean
  clickEvent: MouseEvent
  isValid?: () => boolean
}
export default ({ menuArr, clickEvent, fitContent, isValid }: IArgs): Promise<IMenu | 'cancel'> => {
  if (isValid && !isValid()) return Promise.resolve('cancel')
  return new Promise((resolve, _reject) => {
    const div = document.createElement('div')
    document.body.appendChild(div)

    const confirmCallback = (item: IMenu) => {
      render(null, div)
      div.remove()
      resolve(!isValid || isValid() ? item : 'cancel')
    }

    const cancelCallback = () => {
      render(null, div)
      div.remove()
      resolve('cancel')
    }
    const vnode = createVNode(rightClickMenu, {
      menuArr,
      fitContent,
      clickEvent,
      isValid,
      confirmCallback,
      cancelCallback
    })
    attachAppContext(vnode)
    render(vnode, div)
  })
}
