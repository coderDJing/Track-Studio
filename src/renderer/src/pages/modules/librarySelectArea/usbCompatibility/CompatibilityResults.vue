<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import type { CompatibilityReport } from '@shared/usbCompatibility'
import type { CatalogTrack } from '@shared/usbCompatibilityCatalog'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import CompatibilityIssues from './CompatibilityIssues.vue'
import CompatibilityDifferences from './CompatibilityDifferences.vue'
import CompatibilityPlayer from './media/CompatibilityPlayer.vue'
import CompatibilityImport from './media/CompatibilityImport.vue'
import { cleanupAudioPath } from '../usbCleanup/usbCleanupMedia'
import { severityOrder, type Assessment, type TrackRow } from './assessment'
import { tr } from './useCompatibility'

const props = defineProps<{
  report: CompatibilityReport
  assessment: Assessment
  runId: string
  rootPath: string
}>()
const catalog = computed(() => props.report.catalog)
const tabs = ['tracks', 'models', 'diff'] as const
const tab = ref<(typeof tabs)[number]>('tracks')
const model = ref([...props.assessment.counts.keys()][0])
const query = ref('')
const category = ref('')
const severity = ref('')
const includeOk = ref(false)
const selection = shallowRef(new Set<string>())
const playing = shallowRef<CatalogTrack>()
const player = useTemplateRef<InstanceType<typeof CompatibilityPlayer>>('player')
const importing = ref<string[]>()
const list = useTemplateRef<HTMLElement>('list')
const differences = computed(() => catalog.value.differences.filter((d) => d.status !== 'same'))
const categories = ['audio', 'firmware', 'cue', 'library', 'limits', 'filesystem']
const byPlayer = computed(() => (tab.value === 'models' ? model.value : ''))
const matches = (issue: TrackRow['issues'][number]) =>
  (!category.value || issue.category === category.value) &&
  (!severity.value || issue.severity === severity.value)
const globalAlerts = computed(() =>
  props.assessment.global.filter((i) => !byPlayer.value || i.device === byPlayer.value)
)
const currentRows = computed(() =>
  props.assessment.rows
    .map((row) => {
      const issues = byPlayer.value
        ? row.issues.filter((i) => i.device === byPlayer.value)
        : row.issues
      const priority = severityOrder.findIndex((key) =>
        issues.some((issue) => issue.severity === key)
      )
      return { track: row.track, issues, priority: priority < 0 ? severityOrder.length : priority }
    })
    .sort((a, b) => a.priority - b.priority)
)
const levels = computed(() =>
  severityOrder.map((key) => ({
    key,
    count: currentRows.value.filter((row) => row.issues.some((issue) => issue.severity === key))
      .length
  }))
)
const playlists = computed(() => {
  const map = new Map<string, Set<string>>()
  for (const p of catalog.value.playlists) {
    const name = [...p.folders, p.name].join(' / ')
    for (const id of p.trackIds) {
      if (!map.has(id)) map.set(id, new Set())
      map.get(id)!.add(name)
    }
  }
  return map
})
const filtered = computed(() => {
  const rows: TrackRow[] = []
  const needle = query.value.trim().toLowerCase()
  for (const { track, issues } of currentRows.value) {
    if (needle && ![track.title, track.artist].some((s) => s.toLowerCase().includes(needle)))
      continue
    const hits = issues.filter(matches)
    if (hits.length || (!issues.length && includeOk.value && !category.value && !severity.value))
      rows.push({ track, issues: hits })
  }
  return rows
})
const page = ref(0)
const size = 48
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / size)))
const visible = computed(() => filtered.value.slice(page.value * size, (page.value + 1) * size))
watch(filtered, () => {
  page.value = 0
})
watch(visible, () => {
  if (list.value) list.value.scrollTop = 0
})
function toggle(id: string) {
  const next = new Set(selection.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selection.value = next
}
function preview(track: CatalogTrack) {
  if (playing.value?.id === track.id) player.value?.toggle()
  else playing.value = track
}
function reveal(track: CatalogTrack) {
  if (!props.report.audio[track.id]?.facts) return
  const file = cleanupAudioPath({ path: props.rootPath }, track)
  window.electron.ipcRenderer.send('show-item-in-folder', file)
}
function facts(id: string) {
  const f = props.report.audio[id]?.facts
  if (!f) return ''
  return [
    f.extension === f.codec ? '' : f.extension.toUpperCase(),
    f.codec.toUpperCase(),
    f.sampleRate ? f.sampleRate / 1000 + ' kHz' : '',
    f.bitDepth ? f.bitDepth + ' bit' : '',
    f.bitrate ? f.bitrate + ' kbps' : '',
    f.channels ? f.channels + ' ch' : ''
  ]
    .filter(Boolean)
    .join(' · ')
}
function startImport() {
  playing.value = undefined
  importing.value = props.assessment.rows
    .filter((row) => selection.value.has(row.track.id))
    .map((row) => row.track.id)
}
</script>
<template>
  <section class="results">
    <div v-if="catalog.errors.length" role="alert" class="global warn">
      {{ tr('sourceError') }} {{ catalog.errors.join(' · ') }}
    </div>
    <div class="row title-row">
      <BubbleBoxTrigger :title="tr('issueHelp')" class="total"
        ><b>{{ tr('issues', { n: assessment.affected }) }}</b></BubbleBoxTrigger
      >
      <span v-if="assessment.global.length" class="muted">{{
        tr('globalCount', { n: assessment.global.length })
      }}</span>
      <span class="fill" />
      <nav>
        <button v-for="key in tabs" :key="key" :aria-pressed="tab === key" @click="tab = key">
          {{ tr(key) }}{{ key === 'diff' ? ' (' + differences.length + ')' : '' }}
        </button>
      </nav>
    </div>
    <div v-if="tab === 'models'" class="models row">
      <button
        v-for="[id, n] of assessment.counts"
        :key="id"
        :aria-pressed="id === model"
        @click="model = id"
      >
        {{ id }} · {{ n }}
      </button>
    </div>
    <div v-if="globalAlerts.length" class="global">
      <b>{{ tr('global') }}</b>
      <CompatibilityIssues :items="globalAlerts" />
    </div>
    <CompatibilityDifferences
      v-if="tab === 'diff'"
      class="fill"
      :catalog="catalog"
      :diffs="differences"
    />
    <template v-else>
      <div class="filters row">
        <input
          v-model="query"
          class="fill"
          type="search"
          :placeholder="tr('search')"
          :aria-label="tr('search')"
        />
        <select v-model="category" :aria-label="tr('allIssues')">
          <option value="">{{ tr('allIssues') }}</option>
          <option v-for="key in categories" :key="key" :value="key">
            {{ tr(key === 'firmware' ? 'versionLabel' : key) }}
          </option>
        </select>
        <nav class="levels" :aria-label="tr('allLevels')">
          <button :aria-pressed="!severity" @click="severity = ''">{{ tr('allLevels') }}</button>
          <button
            v-for="{ key, count } in levels"
            :key="key"
            :class="key"
            :aria-pressed="severity === key"
            @click="severity = severity === key ? '' : key"
          >
            {{ tr(key) }} {{ count }}
          </button>
        </nav>
        <label class="row"
          ><input v-model="includeOk" type="checkbox" />{{ tr('allTracks') }}</label
        >
      </div>
      <div ref="list" class="list fill">
        <div v-if="!visible.length" class="blank">
          {{
            tr(
              !catalog.tracks.length
                ? 'empty'
                : assessment.affected || severity || category || query
                  ? 'noRows'
                  : 'match'
            )
          }}
        </div>
        <article
          v-for="{ track, issues } in visible"
          :key="track.id"
          class="row track"
          :class="{ checked: selection.has(track.id) }"
        >
          <BubbleBoxTrigger
            tag="label"
            :title="report.audio[track.id]?.issue ? tr('unknown') : tr('pick')"
          >
            <input
              type="checkbox"
              :aria-label="tr('pick') + ' ' + track.title"
              :checked="selection.has(track.id)"
              :disabled="!!report.audio[track.id]?.issue"
              @change="toggle(track.id)"
            />
          </BubbleBoxTrigger>
          <div class="fill" @dblclick="!report.audio[track.id]?.issue && preview(track)">
            <BubbleBoxTrigger :title="track.path" class="clip name"
              >{{ track.title
              }}<span v-if="track.artist" class="muted">
                · {{ track.artist }}</span
              ></BubbleBoxTrigger
            >
            <div class="details muted row">
              {{ facts(track.id) }}
              <button
                v-if="report.audio[track.id]?.facts"
                class="link"
                @click="reveal(track)"
                @dblclick.stop
              >
                {{ tr('locate') }}
              </button>
            </div>
            <details v-if="playlists.get(track.id)?.size">
              <summary>{{ tr('folder') }} · {{ playlists.get(track.id)?.size }}</summary>
              <div v-for="p in playlists.get(track.id)" :key="p">{{ p }}</div>
            </details>
            <CompatibilityIssues v-if="issues.length" :items="issues" />
            <span v-else class="muted">{{ tr('ok') }}</span>
          </div>
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            class="button"
            :title="tr('preview') + ' · ' + track.title"
            :disabled="!!report.audio[track.id]?.issue"
            @click="preview(track)"
            >{{ tr('preview') }}</BubbleBoxTrigger
          >
        </article>
      </div>
      <div class="row summary">
        <span class="muted">{{ tr('rowCount', { n: filtered.length }) }}</span>
        <template v-if="pages > 1">
          <button v-if="page" class="link" @click="page--">{{ tr('prev') }}</button>
          <span>{{ page + 1 }} / {{ pages }}</span>
          <button v-if="page + 1 < pages" class="link" @click="page++">{{ tr('next') }}</button>
        </template>
        <span class="fill" />
        <span>{{ tr('selected', { n: selection.size }) }}</span>
        <button v-if="selection.size" class="link" @click="selection = new Set()">
          {{ tr('clear') }}
        </button>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          class="button"
          :title="tr(selection.size ? 'import' : 'choose')"
          :disabled="!selection.size"
          @click="startImport"
          >{{ tr('import') }}</BubbleBoxTrigger
        >
      </div>
    </template>
    <CompatibilityPlayer
      v-if="playing"
      ref="player"
      :track="playing"
      :root-path="rootPath"
      :run-id="runId"
      @close="playing = undefined"
    />
    <CompatibilityImport
      v-if="importing"
      :catalog="catalog"
      :run-id="runId"
      :ids="importing"
      :root-path="rootPath"
      @close="importing = undefined"
    />
  </section>
</template>
<style scoped lang="scss">
.levels {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 1px;
  button {
    padding: 3px 5px;
  }
  .blocked {
    color: var(--danger-text);
  }
  .limited {
    color: var(--warning-text);
  }
}
.results {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.title-row,
.models,
.filters,
.global,
.summary {
  padding: 9px 12px;
  border-bottom: 1px solid var(--border);
  flex: none;
}
.title-row,
.models,
.filters,
.summary {
  flex-wrap: wrap;
}
.title-row {
  nav {
    display: flex;
    gap: 3px;
  }
}
nav button,
.models button {
  padding: 4px 9px;
  border: 1px solid transparent;
  border-radius: 3px;
  background: none;
  color: var(--text);
  font-size: 12px;
  cursor: pointer;
  &:hover {
    background: var(--hover);
  }
  &[aria-pressed='true'] {
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
    color: var(--text-bright);
  }
}
.filters input[type='search'] {
  min-width: 110px;
}
.filters label {
  white-space: nowrap;
}
.models,
.global {
  max-height: 100px;
  overflow: auto;
}
.global {
  background: var(--bg-chrome);
}
.list {
  min-height: 0;
  overflow: auto;
}
.track {
  border-bottom: 1px solid var(--border);
  padding: 9px 14px;
  line-height: 1.6;
  &:hover {
    background: var(--hover);
  }
  &.checked {
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }
  .name {
    font-weight: 600;
    color: var(--text-bright);
  }
  .name span {
    font-weight: 400;
  }
  details {
    color: var(--text-weak);
    overflow-wrap: anywhere;
    font-size: 11px;
    summary {
      cursor: pointer;
    }
  }
}
.details {
  font-variant-numeric: tabular-nums;
  font-size: 11px;
}
.blank {
  text-align: center;
  color: var(--text-weak);
  padding: 42px 12px;
}
.summary {
  border-bottom: none;
  border-top: 1px solid var(--border);
}
</style>
