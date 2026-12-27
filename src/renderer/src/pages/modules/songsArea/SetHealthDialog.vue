<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { openSetPreflight } from '@renderer/components/openSetPreflight'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import type { SongsAreaPaneKey } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import { createSetPaneLocator } from './setPaneLocator'
import { healthCategories, type HealthCategory } from './setHealth'
import type { useSetHealthCheck } from './composables/useSetHealthCheck'

const props = defineProps<{
  playlistUuid: string
  playlistName: string
  pane: SongsAreaPaneKey
  check: ReturnType<typeof useSetHealthCheck>
}>()
const emit = defineEmits<{ close: [] }>()
const runtime = useConfirmDialogPresence()
const locate = createSetPaneLocator(props.playlistUuid, props.pane)
const shell = useTemplateRef<HTMLElement>('shell')
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const { state, report, fillCount, phase, progress, notice, run, fill, dispose } = props.check
const close = () => {
  if (phase.value !== 'running' && phase.value !== 'rechecking') dispose()
  closeWithAnimation(() => emit('close'))
}
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, close)
const filters = ['all', ...healthCategories] as const
const filter = ref<HealthCategory | 'all'>('all')
const page = ref(0)
const pageSize = 50
function selectFilter(category: (typeof filters)[number]) {
  filter.value = category
  page.value = 0
}

const filtered = computed(() => {
  const issues = report.value?.issues ?? []
  const category = filter.value
  return category === 'all' ? issues : issues.filter((row) => row[category])
})
const pageCount = computed(() => Math.ceil(filtered.value.length / pageSize))
const rows = computed(() =>
  filtered.value.slice(page.value * pageSize, (page.value + 1) * pageSize)
)
const fileReasons = {
  missing: 'playlist.preflightMissing',
  pending: 'playlist.preflightPending',
  failed: 'netease.downloadFailedTitle'
}
const summary = computed(() => {
  if (state.value === 'failed') return t('playlist.preflightFailed')
  if (state.value === 'changed') return t('playlist.health.changed')
  if (!report.value) return t('playlist.health.checking')
  const { total, issues } = report.value
  if (!total) return t('playlist.preflightEmpty')
  if (!issues.length) return t('playlist.health.clear', { total })
  return t('playlist.health.summary', { total, count: issues.length })
})

watch(report, (next) => {
  if (!next || (filter.value !== 'all' && next.counts[filter.value] === 0)) {
    selectFilter('all')
  } else {
    page.value = Math.min(page.value, Math.max(0, pageCount.value - 1))
  }
})

const fillStatus = computed(() => {
  if (progress.value)
    return t('playlist.health.running', { now: progress.value.now, total: progress.value.total })
  if (phase.value !== 'idle') return t('playlist.health.' + phase.value)
  if (!notice.value) return ''
  if (notice.value === 'queueFailed') return t('tracks.analysisQueueFailed')
  return t('playlist.health.' + notice.value, { count: report.value?.counts.analysis })
})

function startFill() {
  shell.value?.focus({ preventScroll: true })
  void fill()
}

function startCheck() {
  shell.value?.focus({ preventScroll: true })
  void run()
}

watch(state, (next) => {
  if (next === 'changed') shell.value?.focus({ preventScroll: true })
})

function showItem(id: string) {
  emit('close')
  locate(id)
}

function checkAudio() {
  emit('close')
  runtime.setSongsAreaActivePane(props.pane)
  openSetPreflight(props.playlistUuid, props.playlistName)
}
</script>

<template>
  <div class="dialog unselectable" :class="{ 'dialog-visible': dialogVisible }">
    <section
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner set-health"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
      @keydown.stop
      @keyup.stop
    >
      <header :id="titleId" class="dialog-title dialog-header">
        {{ t('playlist.health.title') }}
      </header>
      <div class="overview">
        <bubbleBoxTrigger class="name" :title="playlistName" only-when-overflow>
          {{ playlistName }}
        </bubbleBoxTrigger>
        <span role="status" :class="{ warning: state === 'failed' || state === 'changed' }">
          {{ summary }}
        </span>
      </div>
      <template v-if="report?.issues.length">
        <div class="filters" role="group" :aria-label="t('playlist.health.filter')">
          <button
            v-for="category in filters"
            :key="category"
            type="button"
            :aria-pressed="filter === category"
            @click="selectFilter(category)"
          >
            {{ t('playlist.health.' + category) }}
            <span>{{ category === 'all' ? report.issues.length : report.counts[category] }}</span>
          </button>
        </div>
        <div
          :key="filter + page"
          class="results"
          :style="{ height: Math.min(report.issues.length * 48 + 40, 420) + 'px' }"
        >
          <table v-if="rows.length">
            <thead>
              <tr>
                <th class="number">{{ t('playlist.preflightOrder') }}</th>
                <th class="track">{{ t('playlist.preflightTrack') }}</th>
                <th>{{ t('playlist.preflightResult') }}</th>
                <th class="action"></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.id">
                <td class="number">{{ row.position }}</td>
                <td>
                  <bubbleBoxTrigger class="name" :title="row.name + '\n' + row.filePath">
                    {{ row.name }}
                  </bubbleBoxTrigger>
                </td>
                <td>
                  <div v-if="row.files" class="warning">{{ t(fileReasons[row.files]) }}</div>
                  <div v-if="row.duplicate">
                    {{ t('playlist.health.repeated', { first: row.duplicate }) }}
                  </div>
                  <div v-if="row.analysis">
                    {{
                      t('playlist.health.incomplete', {
                        items: row.analysis.fields
                          .map((field) => t('tracks.reanalysisOption' + field))
                          .join(t('playlist.health.separator'))
                      })
                    }}
                    <span v-if="row.analysis.locked"> · {{ t('tracks.analysisLocked') }}</span>
                  </div>
                  <div v-if="row.tempo?.review">{{ row.tempo.review }}</div>
                  <div v-if="row.tempo?.gap">
                    {{ t('playlist.setAutoOrderTempoGap', row.tempo.gap) }}
                  </div>
                </td>
                <td class="action">
                  <button type="button" class="button button--compact" @click="showItem(row.id)">
                    {{ t('playlist.preflightLocate') }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
          <div v-else class="empty">{{ t('playlist.health.none') }}</div>
        </div>
        <div v-if="report.issues.length > pageSize" class="pages">
          <template v-if="pageCount > 1">
            <button type="button" class="button button--compact" :disabled="!page" @click="page--">
              {{ t('similarTracks.previousPage') }}
            </button>
            {{ page + 1 }} / {{ pageCount }}
            <button
              type="button"
              class="button button--compact"
              :disabled="page + 1 === pageCount"
              @click="page++"
            >
              {{ t('similarTracks.nextPage') }}
            </button>
          </template>
        </div>
      </template>
      <div
        v-if="fillStatus"
        role="status"
        class="fill-status"
        :class="{ warning: notice && notice !== 'complete' }"
      >
        <progress
          v-if="progress"
          :value="progress.now"
          :max="progress.total"
          :aria-label="t('tracks.analyzingMissingTracks')"
        ></progress>
        {{ fillStatus }}
      </div>
      <footer class="dialog-footer">
        <bubbleBoxTrigger
          v-if="report?.total && phase === 'idle'"
          tag="button"
          type="button"
          class="button decode"
          :title="t('playlist.health.decodeHint')"
          @click="checkAudio"
        >
          {{ t('playlist.health.decode') }}
        </bubbleBoxTrigger>
        <button
          v-if="state !== 'checking' && phase === 'idle'"
          type="button"
          class="button"
          @click="startCheck"
        >
          {{ t('playlist.preflightAgain') }}
        </button>
        <bubbleBoxTrigger
          v-if="report?.counts.analysis && phase === 'idle'"
          tag="button"
          wrapper-tag="span"
          type="button"
          class="button button--primary fill"
          :disabled="!fillCount"
          :title="t(fillCount ? 'playlist.health.fillHint' : 'playlist.health.locked')"
          @click.stop="startFill"
        >
          {{
            fillCount ? t('playlist.health.fill', { count: fillCount }) : t('tracks.analysisLocked')
          }}
        </bubbleBoxTrigger>
        <button
          type="button"
          class="button"
          :class="{ 'button--primary': !fillCount }"
          @click="close"
        >
          {{ t(progress ? 'playlist.preflightHide' : 'common.close') }}
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped lang="scss" src="./SetHealthDialog.scss"></style>
