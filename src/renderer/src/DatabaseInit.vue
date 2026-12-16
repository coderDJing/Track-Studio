<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import type { LibrarySchemaV36MigrationProgress } from 'src/main/librarySchemaV36Migration'
import { t } from '@renderer/utils/translate'
import { formatWindowTitle } from '@renderer/utils/windowTitle'

const props = defineProps<{ progress: LibrarySchemaV36MigrationProgress | null }>()
const databaseInitWindowTitle = computed(() =>
  formatWindowTitle(t('database.schemaMigrationTitle'))
)
const failed = computed(() => props.progress?.phase === 'failed')
const closeButtonRef = useTemplateRef<HTMLButtonElement>('closeButtonRef')
const schemaMigrationStatus = computed(() => {
  switch (props.progress?.phase) {
    case 'checking-version':
      return t('database.schemaMigrationCheckingVersion')
    case 'checking-space':
      return t('database.schemaMigrationCheckingSpace')
    case 'creating-backup':
      return t('database.schemaMigrationCreatingBackup')
    case 'converting':
      return t('database.schemaMigrationConverting')
    case 'restoring-time-basis':
      return t('database.schemaMigrationRestoringTimeBasis')
    case 'validating':
      return t('database.schemaMigrationValidating')
    case 'complete':
      return t('database.schemaMigrationComplete')
    case 'failed':
      return t('database.schemaMigrationFailed')
    default:
      return t('database.schemaMigrationCheckingVersion')
  }
})
const schemaMigrationPercent = computed(() => {
  const progress = props.progress
  if (!progress) return 0
  if (progress.phase === 'checking-version') return 3
  if (progress.phase === 'checking-space') return 8
  if (progress.phase === 'creating-backup') {
    const totalPages = Number(progress.totalPages)
    const processedPages = Number(progress.processedPages)
    if (Number.isFinite(totalPages) && totalPages > 0 && Number.isFinite(processedPages)) {
      return Math.round(10 + Math.min(1, Math.max(0, processedPages / totalPages)) * 60)
    }
    return 10
  }
  if (progress.phase === 'converting' || progress.phase === 'restoring-time-basis') {
    const totalRows = Number(progress.totalRows)
    const processedRows = Number(progress.processedRows)
    if (Number.isFinite(totalRows) && totalRows > 0 && Number.isFinite(processedRows)) {
      return Math.round(70 + Math.min(1, Math.max(0, processedRows / totalRows)) * 24)
    }
    return 70
  }
  if (progress.phase === 'validating') return 97
  if (progress.phase === 'complete') return 100
  return 0
})
const schemaMigrationUnitProgress = computed(() => {
  const progress = props.progress
  const totalPages = Number(progress?.totalPages)
  const processedPages = Number(progress?.processedPages)
  if (progress?.phase === 'creating-backup' && Number.isFinite(totalPages) && totalPages > 0) {
    return t('database.schemaMigrationBackupProgress', {
      processedPages: Math.min(
        Math.max(0, Math.floor(processedPages) || 0),
        Math.floor(totalPages)
      ),
      totalPages: Math.floor(totalPages)
    })
  }
  const totalRows = Number(progress?.totalRows)
  const processedRows = Number(progress?.processedRows)
  if (
    (progress?.phase !== 'converting' && progress?.phase !== 'restoring-time-basis') ||
    !Number.isFinite(totalRows) ||
    totalRows <= 0
  )
    return ''
  return t('database.schemaMigrationRecordProgress', {
    processedRows: Math.min(Math.max(0, Math.floor(processedRows) || 0), Math.floor(totalRows)),
    totalRows: Math.floor(totalRows)
  })
})

watch(
  databaseInitWindowTitle,
  (title) => {
    document.title = title
  },
  { immediate: true }
)

const closeSchemaMigrationWindow = () => {
  if (failed.value) window.electron.ipcRenderer.send('databaseSchemaMigrationWindow-close')
}

const handleKeydown = (event: KeyboardEvent) => {
  if (
    !failed.value ||
    event.key !== 'Escape' ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.shiftKey ||
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.repeat
  ) {
    return
  }
  event.preventDefault()
  closeSchemaMigrationWindow()
}

watch(
  failed,
  (isFailed) => {
    if (isFailed) closeButtonRef.value?.focus({ preventScroll: true })
  },
  { flush: 'post' }
)

onMounted(() => {
  if (typeof window !== 'undefined') window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <div class="schema-migration-card">
    <header class="schema-migration-title canDrag">{{ t('database.schemaMigrationTitle') }}</header>
    <main
      class="schema-migration-body"
      tabindex="0"
      :aria-label="t('database.schemaMigrationTitle')"
    >
      <div
        id="schema-migration-status"
        class="schema-migration-status"
        :class="{ 'schema-migration-status--failed': failed }"
        role="status"
      >
        {{ schemaMigrationStatus }}
      </div>
      <template v-if="progress && !failed">
        <div
          class="schema-migration-progress"
          role="progressbar"
          aria-labelledby="schema-migration-status"
          :aria-valuenow="schemaMigrationPercent"
          aria-valuemin="0"
          aria-valuemax="100"
        >
          <div
            class="schema-migration-progress-fill"
            :style="{ width: `${schemaMigrationPercent}%` }"
          />
        </div>
        <div class="schema-migration-percent">{{ schemaMigrationPercent }}%</div>
        <div v-if="schemaMigrationUnitProgress" class="schema-migration-record-progress">
          {{ schemaMigrationUnitProgress }}
        </div>
      </template>
      <div v-if="failed" class="schema-migration-error" role="alert">
        <div>{{ t('database.schemaMigrationFailedHint') }}</div>
        <div v-if="progress?.message">{{ progress.message }}</div>
        <div v-if="progress?.backupPath">
          {{ t('database.schemaMigrationBackupRetained') }} {{ progress.backupPath }}
        </div>
      </div>
      <div v-if="progress?.databasePath" class="schema-migration-path">
        {{ progress.databasePath }}
      </div>
      <div v-if="!failed && progress?.phase !== 'complete'" class="schema-migration-hint">
        {{ t('database.schemaMigrationBlockingHint') }}
      </div>
    </main>
    <footer v-if="failed" class="schema-migration-footer">
      <button ref="closeButtonRef" type="button" class="button" @click="closeSchemaMigrationWindow">
        {{ t('common.close') }}
      </button>
    </footer>
  </div>
</template>

<style lang="scss">
#app {
  color: var(--text);
  background-color: var(--bg);
  height: 100vh;
}

body {
  margin: 0;
  background-color: var(--bg);
}
</style>

<style scoped>
.schema-migration-card {
  height: 100%;
  display: flex;
  flex-direction: column;
}

.schema-migration-title {
  flex-shrink: 0;
  text-align: center;
  padding: 8px 80px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-bright, var(--text));
  background-color: var(--bg-chrome);
  border-bottom: 1px solid var(--border);
}

.schema-migration-body {
  flex: 1;
  min-height: 0;
  padding: 14px 20px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  user-select: text;
}

.schema-migration-body:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.schema-migration-status {
  color: var(--accent-text, var(--accent));
}

.schema-migration-status--failed,
.schema-migration-error {
  color: var(--danger-text);
}

.schema-migration-progress {
  height: 8px;
  margin-top: 12px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--bg-elev);
  border: 1px solid var(--border);
}

.schema-migration-progress-fill {
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
}

@media (prefers-reduced-motion: no-preference) {
  .schema-migration-progress-fill {
    transition: width 180ms ease-out;
  }
}

.schema-migration-percent,
.schema-migration-record-progress {
  margin-top: 6px;
  color: var(--text-weak);
  font-size: 12px;
}

.schema-migration-path,
.schema-migration-error,
.schema-migration-hint {
  margin-top: 10px;
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.schema-migration-error {
  display: grid;
  gap: 6px;
}

.schema-migration-path,
.schema-migration-hint {
  color: var(--text-weak);
}

.schema-migration-footer {
  flex-shrink: 0;
  display: flex;
  justify-content: flex-end;
  padding: 12px 20px;
  border-top: 1px solid var(--border);
}

.schema-migration-footer .button {
  min-width: 88px;
}

.schema-migration-footer .button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
