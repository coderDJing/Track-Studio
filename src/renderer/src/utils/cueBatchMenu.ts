import type { IMenu, ISongInfo } from 'src/types/globals'
import type { CueBatchRequest, CueBatchResult, CueWrite } from '@shared/cueBatch'
import { createVNode, render } from 'vue'
import { attachAppContext } from './appContext'
import { t } from './translate'
import emitter from './mitt'
import { rendererFilePathKey } from './filePathComparison'
import { useCueTemplates } from '@renderer/composables/cueTemplates/useCueTemplates'

function notice(message: string) {
  emitter.emit('songsArea/clipboardHint', { message })
}
async function report(job: Promise<CueBatchResult>) {
  try {
    const result = await job
    notice(t(result.canceled ? 'cueBatch.stopped' : 'cueBatch.finished', { ...result }))
  } catch {
    notice(t('cueBatch.error'))
  }
}

async function undo() {
  const history: { batchId: string; count: number } | null =
    await window.electron.ipcRenderer.invoke('song:cue-batch-history')
  if (!history) return notice(t('cueBatch.noHistory'))
  const { batchId, count } = history
  const { default: confirm } = await import('@renderer/components/confirmDialog')
  const answer = await confirm({
    title: t('cueBatch.undo'),
    content: [t('cueBatch.undoConfirm', { count })],
    confirmText: t('cueBatch.restore'),
    cancelText: t('cueBatch.cancel')
  })
  if (answer === 'confirm')
    void report(window.electron.ipcRenderer.invoke('song:cue-batch-undo', batchId))
}

async function openBatch(songs: ISongInfo[], templateId: string) {
  const { default: CueBatchDialog } =
    await import('@renderer/components/cueBatch/CueBatchDialog.vue')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const close = () => {
    render(null, container)
    container.remove()
  }
  const node = createVNode(CueBatchDialog, {
    songs,
    templateId,
    onClose: close,
    onApply: (request: CueBatchRequest, tracks: CueWrite[]) => {
      close()
      void report(window.electron.ipcRenderer.invoke('song:cue-batch-apply', request, tracks))
    }
  })
  attachAppContext(node)
  render(node, container)
}

export function addCueBatchMenu(menu: IMenu[][], selection: ISongInfo[]) {
  const { templates, lastId } = useCueTemplates()
  const songs = [
    ...new Map(
      selection.map((song) => [
        song.setItemId ? 'set:' + song.setItemId : rendererFilePathKey(song.filePath),
        song
      ])
    ).values()
  ]
  if (!songs.length) return null
  const children: IMenu[] = templates.value.map(({ id, name }) => ({
    menuName: 'cueBatch.template',
    cueTemplate: { id, name }
  }))
  children.push({ menuName: 'cueBatch.manage' }, { menuName: 'cueBatch.undo' })
  menu.push([{ menuName: 'cueBatch.menu', children }])
  return async (item: IMenu) => {
    if (!item.menuName.startsWith('cueBatch.')) return false
    try {
      if (item.menuName === 'cueBatch.manage') {
        const { openCueTemplateEditor } =
          await import('@renderer/components/cueTemplates/openCueTemplateEditor')
        await openCueTemplateEditor({ songs, templateId: lastId.value })
      } else if (item.menuName === 'cueBatch.undo') await undo()
      else if (item.cueTemplate) await openBatch(songs, item.cueTemplate.id)
    } catch {
      notice(t('cueBatch.error'))
    }
    return true
  }
}
