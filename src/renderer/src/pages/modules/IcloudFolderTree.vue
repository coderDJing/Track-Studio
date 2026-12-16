<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { createIcloudFolderTree, type IcloudFolderNode } from '@renderer/utils/icloudFolderTree'
import {
  icloudDirectory,
  icloudDirectorySelected,
  icloudState,
  icloudInvoke,
  refreshIcloudState
} from '@renderer/utils/icloudLibrary'
import type { IcloudFolderListing } from '@shared/icloudLibrary'
import { t } from '@renderer/utils/translate'
import IcloudFolderTreeNode from './IcloudFolderTreeNode.vue'
import emitter from '@renderer/utils/mitt'
const tree = createIcloudFolderTree({
  token: () => icloudState.value?.rootToken || '',
  fetch: (relative, token) => icloudInvoke<IcloudFolderListing>('icloud:folders', relative, token),
  listed: (node: IcloudFolderNode) => {
    const prefix = node.relativePath ? `${node.relativePath}/` : ''
    if (!icloudDirectory.value.startsWith(prefix) || icloudDirectory.value === node.relativePath)
      return
    const next = `${prefix}${icloudDirectory.value.slice(prefix.length).split('/')[0]}`
    if (!node.children.some((child) => child.relativePath === next)) {
      icloudDirectory.value = node.relativePath
      icloudDirectorySelected.value = false
    }
  }
})
const refreshing = ref(false)
const refreshButton = ref<HTMLButtonElement | null>(null)
const isRootBusy = computed(() => refreshing.value || tree.root.status === 'loading')
async function refreshNode(node: IcloudFolderNode) {
  if (node === tree.root && refreshing.value) return
  const restoreRefreshFocus =
    node === tree.root &&
    typeof document !== 'undefined' &&
    document.activeElement === refreshButton.value
  if (node === tree.root) refreshing.value = true
  try {
    await tree.refresh(node)
    if (alive) emitter.emit('icloud/refresh-directory', node.relativePath)
  } finally {
    if (node === tree.root) {
      refreshing.value = false
      if (alive && restoreRefreshFocus && typeof document !== 'undefined') {
        await nextTick()
        if (alive && !isRootBusy.value && document.activeElement === document.body) {
          refreshButton.value?.focus?.({ preventScroll: true })
        }
      }
    }
  }
}
let alive = true
watch(
  () => icloudState.value?.rootToken,
  (next, previous) => {
    if (!previous || previous === next) return
    tree.reset()
    icloudDirectory.value = ''
    tree.root.name = 'iCloud Drive'
    void tree.load(tree.root)
  }
)
watch(icloudDirectory, (relative) => {
  void tree.reveal(relative)
})
const directoryChanged = (_event: unknown, data: { rootToken: string; directory: string }) => {
  if (data.rootToken !== icloudState.value?.rootToken) return
  const find = (node: IcloudFolderNode): IcloudFolderNode | undefined =>
    node.relativePath === data.directory ? node : node.children.map(find).find(Boolean)
  const node = find(tree.root)
  if (node && node.status === 'ready') void tree.refresh(node)
}
onMounted(async () => {
  window.electron.ipcRenderer.on('icloud:directory-changed', directoryChanged)
  try {
    await refreshIcloudState()
    if (!alive) return
    tree.root.name = 'iCloud Drive'
    await tree.reveal(icloudDirectory.value)
  } catch (reason) {
    if (alive) {
      tree.root.status = 'unavailable'
      tree.root.error = reason instanceof Error ? reason.message : 'unavailable'
    }
  }
})
onUnmounted(() => {
  window.electron.ipcRenderer.removeListener('icloud:directory-changed', directoryChanged)
  alive = false
  tree.dispose()
})
</script>
<template>
  <div class="icloud-folder-tree">
    <header>
      <span>{{ t('icloud.folders') }}</span
      ><button
        ref="refreshButton"
        type="button"
        :disabled="isRootBusy"
        :aria-busy="isRootBusy"
        @click="refreshNode(tree.root)"
      >
        {{ t('icloud.refresh') }}
      </button>
    </header>
    <div role="tree" :aria-label="t('icloud.folders')">
      <IcloudFolderTreeNode
        :node="tree.root"
        :depth="0"
        @toggle="tree.toggle"
        @retry="tree.load($event, true)"
        @refresh="refreshNode"
      />
    </div>
  </div>
</template>
<style scoped lang="scss">
.icloud-folder-tree {
  height: 100%;
  overflow: auto;
  background: var(--bg-chrome);
  color: var(--text);
}
header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  height: 35px;
  box-sizing: border-box;
  padding: 0 10px 0 16px;
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.04em;
  color: var(--text-weak);
}
button {
  background: var(--vscode-btn-bg, var(--bg-elev));
  color: var(--text);
  border: 1px solid var(--vscode-input-border, var(--border));
  border-radius: 4px;
  padding: 2px 8px;
  cursor: pointer;
  font: inherit;
}
button:disabled {
  opacity: 0.55;
  cursor: default;
}
button:focus-visible {
  outline: 1px solid var(--accent);
}
</style>
