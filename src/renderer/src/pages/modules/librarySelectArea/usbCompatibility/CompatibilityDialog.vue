<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { CatalogSource } from '@shared/usbCompatibilityCatalog'
import { devices } from '@shared/usbCompatibilityRules'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import CompatibilityShell from './CompatibilityShell.vue'
import CompatibilityResults from './CompatibilityResults.vue'
import { tr, useCompatibility } from './useCompatibility'

const props = defineProps<{ source: CatalogSource; label: string }>()
const emit = defineEmits<{ close: [] }>()
const {
  choices,
  valid,
  presets,
  preset,
  presetError,
  loadPreset,
  storePreset,
  select,
  runId,
  collapsed,
  progress,
  report,
  assessment,
  error,
  scanning,
  evaluating,
  mode,
  cancel,
  start
} = useCompatibility(props.source)
const query = ref('')
const saved = ref(false)
const models = computed(() =>
  devices.filter((d) => d.name.toLowerCase().includes(query.value.trim().toLowerCase()))
)
const chosen = computed(() => new Map(choices.value.map((x) => [x.id, x])))
const exists = computed(() => presets.value.some((p) => p.name === preset.value.trim()))
const phase = computed(() =>
  scanning.value
    ? progress.value?.phase === 'tracks'
      ? tr('checking', { n: progress.value.checked, total: progress.value.total })
      : tr('busy')
    : error.value
      ? tr('error')
      : evaluating.value
        ? tr('evaluating')
        : tr(mode.value === 'results' ? 'done' : 'stopped')
)
watch(
  [choices, preset],
  () => {
    saved.value = false
  },
  { deep: true }
)
function save() {
  storePreset()
  saved.value = !presetError.value
}
function restore() {
  collapsed.value = false
}
function choosePreset(event: Event) {
  const field = event.target as HTMLSelectElement
  loadPreset(field.value)
  field.value = ''
}
function escape() {
  if (scanning.value) collapsed.value = true
  else emit('close')
}
defineExpose({ restore })
</script>
<template>
  <button v-if="collapsed" type="button" class="compat-notice" role="status" @click="restore">
    <strong>{{ tr('title') }} · {{ phase }}</strong>
    <span>{{ scanning ? tr('show') : tr('restore') }}</span>
    <progress
      v-if="scanning"
      :max="progress?.total || 1"
      :value="progress?.total ? progress.checked : undefined"
    />
  </button>
  <CompatibilityShell v-else @close="escape">
    <div class="compat">
      <header class="row bar">
        <b>{{ tr(source.playlistId ? 'single' : 'whole') }}</b>
        <BubbleBoxTrigger
          class="clip fill"
          :title="label + ' · ' + source.rootPath"
          :only-when-overflow="true"
          >{{ label }} · {{ source.rootPath }}</BubbleBoxTrigger
        >
        <span v-if="report"
          >{{ report.fileSystem }} · {{ tr('count', { n: report.catalog.tracks.length }) }} ·
          {{ tr('cache', { n: report.cached }) }}</span
        >
        <span v-else>{{ tr('readonly') }}</span>
      </header>
      <div class="work">
        <aside :inert="scanning">
          <div class="group">
            <div class="row">
              <b class="fill">{{ tr('players') }} · {{ choices.length }}</b
              ><button v-if="choices.length" class="link" @click="choices = []">
                {{ tr('clear') }}
              </button>
            </div>
            <select
              v-if="presets.length"
              :aria-label="tr('presets')"
              value=""
              @change="choosePreset"
            >
              <option value="">{{ tr('presets') }}</option>
              <option v-for="p in presets" :key="p.name" :value="p.name">{{ p.name }}</option>
            </select>
            <input
              v-model="query"
              type="search"
              :placeholder="tr('findPlayer')"
              :aria-label="tr('findPlayer')"
            />
          </div>
          <div class="devices">
            <div v-for="d in models" :key="d.id" class="device" :class="{ on: chosen.has(d.id) }">
              <label class="row"
                ><input type="checkbox" :checked="chosen.has(d.id)" @change="select(d.id)" />{{
                  d.name
                }}</label
              >
              <div v-if="chosen.has(d.id)" class="row model-settings">
                <input
                  :value="chosen.get(d.id)?.firmware"
                  :placeholder="tr('version')"
                  :aria-label="d.name + ' ' + tr('firmware')"
                  maxlength="12"
                  @input="
                    chosen.get(d.id)!.firmware = ($event.target as HTMLInputElement).value.trim()
                  "
                />
                <a :href="d.manual" target="_blank" rel="noopener noreferrer">{{ tr('manual') }}</a>
              </div>
            </div>
          </div>
          <div class="group bottom">
            <span class="muted">{{ tr('firmware') }}</span>
            <div class="row">
              <input
                v-model="preset"
                class="fill"
                maxlength="48"
                :placeholder="tr('presetName')"
                :aria-label="tr('presetName')"
              />
              <BubbleBoxTrigger
                tag="button"
                wrapper-tag="span"
                class="button"
                :title="!valid ? tr('noDevice') : tr('presetName')"
                :disabled="!preset.trim() || !valid"
                @click="save"
                >{{ tr(saved ? 'updated' : exists ? 'overwrite' : 'save') }}</BubbleBoxTrigger
              >
            </div>
            <button v-if="exists" class="link" @click="storePreset(true)">
              {{ tr('remove') }}
            </button>
            <span v-if="presetError" class="warn">{{ presetError }}</span>
          </div>
        </aside>
        <main>
          <div v-if="error" role="alert" class="warn banner">{{ error }}</div>
          <div v-if="choices.length && !valid" class="warn banner">{{ tr('invalid') }}</div>
          <template v-if="report && assessment && valid">
            <div v-if="!report.cacheAvailable" class="warn banner">{{ tr('noCache') }}</div>
            <CompatibilityResults
              :key="runId"
              :report="report"
              :assessment="assessment"
              :root-path="source.rootPath"
              :run-id="runId"
            />
          </template>
          <div v-else class="empty" role="status">
            <template v-if="scanning || evaluating">
              <h3>{{ phase }}</h3>
              <progress
                :max="progress?.total || 1"
                :value="scanning && progress?.total ? progress.checked : undefined"
              />
              <p v-if="scanning">
                {{ tr('cache', { n: progress?.cached ?? 0 }) }} · {{ tr('readonly') }}
              </p>
            </template>
            <template v-else>
              <h3>{{ mode === 'ready' || report ? tr(valid ? 'title' : 'noDevice') : phase }}</h3>
              <div v-if="choices.length" class="target-summary">
                {{ choices.map((d) => [d.id, d.firmware].filter(Boolean).join(' · ')).join(' / ') }}
              </div>
              <p>{{ tr('hint') }}</p>
              <p class="muted">{{ tr('cacheHint') }}</p>
            </template>
          </div>
        </main>
      </div>
      <footer class="row bar">
        <span class="fill muted">{{ report ? tr('scopeChanged') : '' }}</span>
        <template v-if="scanning">
          <button class="button" @click="cancel">{{ tr('cancel') }}</button>
          <button class="button button--primary" @click="collapsed = true">
            {{ tr('background') }}
          </button>
        </template>
        <template v-else>
          <BubbleBoxTrigger
            v-if="report"
            tag="button"
            wrapper-tag="span"
            class="button"
            :title="tr('forceHint')"
            :disabled="!valid"
            @click="start(true)"
            >{{ tr('force') }}</BubbleBoxTrigger
          >
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            class="button button--primary"
            :disabled="!valid"
            :title="valid ? tr('cacheHint') : tr(choices.length ? 'invalid' : 'noDevice')"
            @click="start(false)"
            >{{ tr(report ? 'recheck' : 'begin') }}</BubbleBoxTrigger
          >
          <button class="button" @click="emit('close')">{{ tr('close') }}</button>
        </template>
      </footer>
    </div>
  </CompatibilityShell>
</template>
<style lang="scss" scoped>
.compat-notice {
  position: fixed;
  right: 22px;
  bottom: 38px;
  z-index: 1100;
  display: grid;
  gap: 7px;
  min-width: 268px;
  padding: 12px 16px;
  border: 1px solid var(--border-strong);
  border-left: 3px solid var(--accent);
  background: var(--bg-elev);
  color: var(--text);
  text-align: left;
  cursor: pointer;
  font-size: 12px;
  box-shadow: 0 6px 18px color-mix(in srgb, var(--text) 14%, transparent);
  span {
    color: var(--accent-text);
  }
  progress {
    height: 5px;
    width: 100%;
  }
}
.compat {
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  :deep(.row) {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  :deep(.clip) {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  :deep(.fill) {
    flex: 1;
    min-width: 0;
  }
  :deep(.muted) {
    color: var(--text-weak);
  }
  :deep(.warn) {
    color: var(--warning-text);
  }
  :deep(.link),
  :deep(a) {
    font-size: 12px;
    cursor: pointer;
    color: var(--accent-text);
    background: none;
    border: 0;
    padding: 0;
  }
  :deep(.link:hover),
  :deep(a:hover) {
    text-decoration: underline;
  }
  :deep(input:not([type='checkbox'])),
  :deep(select) {
    height: 26px;
    min-width: 0;
    box-sizing: border-box;
    padding: 2px 6px;
    font-size: 12px;
    border: 1px solid var(--border-strong);
    color: var(--text);
    background: var(--bg-elev);
    border-radius: 3px;
  }
  :deep(input[type='checkbox']) {
    margin: 0;
    accent-color: var(--accent);
  }
  :deep(:focus-visible) {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }
}
.bar {
  flex: none;
  padding: 9px 14px;
  white-space: nowrap;
}
header {
  border-bottom: 1px solid var(--border);
}
footer {
  border-top: 1px solid var(--border);
}
.work {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: clamp(210px, 22%, 254px) minmax(0, 1fr);
}
aside,
main {
  min-height: 0;
  display: flex;
  flex-direction: column;
}
aside {
  background: var(--bg-chrome);
  border-right: 1px solid var(--border);
}
.group {
  display: grid;
  gap: 7px;
  padding: 10px;
  border-bottom: 1px solid var(--border);
}
.bottom {
  border-top: 1px solid var(--border);
  border-bottom: none;
}
.devices {
  flex: 1;
  overflow: auto;
}
.device {
  padding: 0 12px;
  label {
    cursor: pointer;
    height: 29px;
  }
  &:hover {
    background: var(--hover);
  }
  &.on {
    box-shadow: inset 3px 0 var(--accent);
    background: color-mix(in srgb, var(--accent) 11%, transparent);
  }
}
.model-settings {
  padding: 0 0 7px 20px;
  input {
    width: 74px;
  }
}
.banner {
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  overflow: auto;
  max-height: 80px;
}
.target-summary {
  color: var(--accent-text);
  margin: 12px 0;
  max-height: 130px;
  overflow: auto;
}
.empty {
  margin: auto;
  max-width: 440px;
  padding: 18px;
  text-align: center;
  line-height: 1.7;
  h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }
  p {
    margin: 8px 0;
  }
  progress {
    width: 100%;
    min-width: 230px;
    margin-top: 14px;
    accent-color: var(--accent);
  }
}
</style>
