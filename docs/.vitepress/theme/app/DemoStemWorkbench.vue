<script setup lang="ts">
import { ref } from 'vue'
import { useData } from 'vitepress'
import LibraryStemSeparationDialog from '@renderer/components/libraryStemSeparationDialog.vue'
import { stemSnapshot, stemTitle } from './demoStemIpc'

const { isDark } = useData()
const revision = ref(0)
</script>

<template>
  <div inert :class="isDark ? 'theme-dark' : 'theme-light'" class="frkb-app frkb-app--dialog-host">
    <LibraryStemSeparationDialog
      :key="revision"
      :file-path="stemSnapshot.filePath"
      :song-title="stemTitle"
      @close="revision++"
    />
  </div>
</template>

<style scoped>
/* 应用按窗口大小限制弹窗；官网按演示容器限制，避免手机视口先把原界面压窄再缩放。 */
.frkb-app :deep(.library-stem-dialog__inner) {
  width: min(780px, calc(100% - 32px));
  max-height: calc(100% - 32px);
}
</style>
