<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  ref,
  shallowReactive,
  useTemplateRef,
  watch,
  watchEffect
} from 'vue'
import type {
  UsbArtworkApplyRequest,
  UsbArtworkGroup,
  UsbArtworkPreview,
  UsbArtworkPreviewRequest,
  UsbCleanupResponse
} from '@shared/pioneerUsbCleanup'
import { useFixedVirtualList } from '@renderer/components/customFileSelector/useFixedVirtualList'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { art, itemName, tr } from './usbCleanupRows'

const props = defineProps<{
  groups: UsbArtworkGroup[]
  runId: string
  busy: boolean
  disabled: boolean
}>()
const emit = defineEmits<{
  back: []
  confirm: [selections: UsbArtworkApplyRequest['selections'], paths: string[]]
}>()
type Preview = UsbArtworkPreview | { status: 'error'; message: string }

const previews = shallowReactive(new Map<string, Preview>())
const checked = shallowReactive(new Set<string>())
const loading = shallowReactive(new Set<string>())
const picking = ref(false)
const query = ref('')
const matching = computed(() => {
  const search = query.value.trim().toLowerCase()
  if (!search) return props.groups
  return props.groups.filter(
    (group) =>
      group.tracks.some((track) => track.audioPath?.toLowerCase().includes(search)) ||
      group.items.some((item) =>
        [itemName(item), item.path].some((field) => field.toLowerCase().includes(search))
      )
  )
})
const rowHeight = 64
const viewport = useTemplateRef<HTMLElement>('viewport')
const { visibleEntries, offsetTop, totalHeight, attachViewport, resetScroll } = useFixedVirtualList(
  matching,
  { rowHeight, overscan: 1 }
)
watch(viewport, attachViewport, { flush: 'post' })
watch(query, resetScroll)
const currentId = ref('')
const current = computed(
  () => matching.value.find((g) => g.id === currentId.value) ?? matching.value[0]
)
const active = computed(() => current.value && previews.get(current.value.id))
const targets = computed(() =>
  active.value?.status === 'ready'
    ? active.value.paths
    : (current.value?.items.map((item) => item.path) ?? [])
)
const selected = computed(() => {
  const selections: UsbArtworkApplyRequest['selections'] = []
  const paths: string[] = []
  for (const id of checked) {
    const preview = previews.get(id)
    if (preview?.status !== 'ready') continue
    selections.push({ id, token: preview.token })
    paths.push(...preview.paths)
  }
  return { selections, paths }
})
const blocked = computed(() => props.disabled || props.busy || picking.value)
const confirmHint = computed(() => {
  if (blocked.value) return tr('wait')
  if (!selected.value.selections.length) return art('chooseFirst')
  if (loading.size) return art('loading')
  return ''
})
function image(id: string) {
  const preview = previews.get(id)
  return preview?.status === 'ready' ? preview.dataUrl : undefined
}
function status(value?: Preview) {
  if (!value) return art('loading')
  if (value.status === 'error') return value.message
  return art(value.status === 'ready' ? value.source : value.status)
}
function rowHint(group: UsbArtworkGroup) {
  return [
    itemName(group.items[0]),
    status(previews.get(group.id)),
    ...group.tracks.map((track) => track.audioPath)
  ].join('\n')
}
let stopped = false
onBeforeUnmount(() => {
  stopped = true
})
async function load(id: string, chooseFile = false) {
  if (stopped || blocked.value || loading.has(id)) return
  const request: UsbArtworkPreviewRequest = { runId: props.runId, id, chooseFile }
  loading.add(id)
  if (chooseFile) picking.value = true
  try {
    const response: UsbCleanupResponse<UsbArtworkPreview | null> =
      await window.electron.ipcRenderer.invoke(
        'pioneer-device-library:cleanup-artwork-preview',
        request
      )
    if (stopped || request.runId !== props.runId) return
    if (!response.ok) throw new Error(response.error)
    if (response.result) {
      checked.delete(id)
      previews.set(id, response.result)
    }
  } catch (err) {
    if (!stopped && request.runId === props.runId) {
      checked.delete(id)
      previews.set(id, {
        status: 'error',
        message: err instanceof Error && err.message ? err.message : art('previewFailed')
      })
    }
  } finally {
    loading.delete(id)
    if (chooseFile) picking.value = false
  }
}
// The scan stays metadata-only. Load pictures only for the active row and visible neighbors.
watchEffect(() => {
  if (blocked.value || !current.value) return
  for (const group of [current.value, ...visibleEntries.value.map(({ item }) => item)]) {
    if (loading.size >= 2) break
    if (!previews.has(group.id) && !loading.has(group.id)) void load(group.id)
  }
})
function toggle(id: string) {
  if (blocked.value || previews.get(id)?.status !== 'ready') return
  currentId.value = id
  if (checked.has(id)) checked.delete(id)
  else checked.add(id)
}
function clearSearch(event: KeyboardEvent) {
  if (query.value && !event.isComposing) {
    event.preventDefault()
    event.stopPropagation()
    query.value = ''
  }
}
function confirm() {
  if (!confirmHint.value) emit('confirm', selected.value.selections, selected.value.paths)
}
</script>
<template>
  <section class="artwork-repair">
    <div class="intro">
      <span>{{ art('instructions') }}</span>
      <input
        v-model="query"
        type="search"
        :placeholder="art('search')"
        :aria-label="art('search')"
        :disabled="busy"
        @keydown.esc="clearSearch"
      />
    </div>
    <div class="columns">
      <div ref="viewport" class="covers" tabindex="0" :aria-label="art('title')">
        <p v-if="!matching.length" class="empty">{{ tr('noMatch') }}</p>
        <div :style="{ height: totalHeight + 'px' }">
          <div :style="{ transform: 'translateY(' + offsetTop + 'px)' }">
            <div
              v-for="{ item } in visibleEntries"
              :key="item.id"
              class="cover-row"
              :class="{ current: current?.id === item.id }"
              :style="{ height: rowHeight + 'px' }"
            >
              <BubbleBoxTrigger
                tag="span"
                :title="
                  previews.get(item.id)?.status === 'ready' ? '' : status(previews.get(item.id))
                "
              >
                <input
                  type="checkbox"
                  :aria-label="tr('select', { name: itemName(item.items[0]) })"
                  :disabled="blocked || previews.get(item.id)?.status !== 'ready'"
                  :checked="checked.has(item.id)"
                  @click="toggle(item.id)"
                />
              </BubbleBoxTrigger>
              <BubbleBoxTrigger
                tag="button"
                type="button"
                class="cover-info"
                :aria-pressed="current?.id === item.id"
                :title="rowHint(item)"
                :max-width="540"
                @click="currentId = item.id"
              >
                <span class="thumb">
                  <img v-if="image(item.id)" :src="image(item.id)" alt="" />
                  <span v-else aria-hidden="true">—</span>
                </span>
                <span class="identity">
                  <span>{{ itemName(item.items[0]) }}</span>
                  <small :class="{ warn: previews.has(item.id) && !image(item.id) }">{{
                    status(previews.get(item.id))
                  }}</small>
                </span>
              </BubbleBoxTrigger>
            </div>
          </div>
        </div>
      </div>
      <div v-if="current" class="cover-detail" tabindex="0">
        <div class="picture">
          <img
            v-if="active?.status === 'ready'"
            :src="active.dataUrl"
            :alt="itemName(current.items[0])"
          />
          <span v-else>{{ status(active) }}</span>
        </div>
        <strong>{{ itemName(current.items[0]) }}</strong>
        <p v-if="current.tracks.length > 1" class="warn">
          {{ art('shared', { count: current.tracks.length }) }}
        </p>
        <div class="source">
          <span>{{ active?.status === 'ready' ? status(active) : art('fileTypes') }}</span>
          <BubbleBoxTrigger tag="span" :title="loading.size ? art('loading') : art('fileTypes')">
            <button
              type="button"
              class="button choose-image"
              :disabled="blocked || !active || !!loading.size"
              @click="load(current.id, true)"
            >
              {{ art('chooseImage') }}
            </button>
          </BubbleBoxTrigger>
        </div>
        <div class="targets">
          <b>{{
            art(active?.status === 'ready' ? 'targets' : 'missingPaths', { count: targets.length })
          }}</b>
          <div v-for="path in targets" :key="path">{{ path }}</div>
        </div>
      </div>
    </div>
    <div class="dialog-footer">
      <span role="status">{{
        art('summary', { count: selected.selections.length, files: selected.paths.length })
      }}</span>
      <BubbleBoxTrigger tag="span" :title="busy || picking ? tr('wait') : ''">
        <button
          type="button"
          class="button back-artwork"
          :disabled="busy || picking"
          @click="emit('back')"
        >
          {{ art('back') }}
        </button>
      </BubbleBoxTrigger>
      <BubbleBoxTrigger tag="span" :title="confirmHint">
        <button
          type="button"
          class="button button--primary confirm-artwork"
          :disabled="!!confirmHint"
          @click="confirm"
        >
          {{ art('confirm') }}
        </button>
      </BubbleBoxTrigger>
    </div>
  </section>
</template>
<style scoped lang="scss">
.artwork-repair {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.intro,
.source,
.dialog-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: space-between;
  flex-wrap: wrap;
  padding: 10px 14px;
  line-height: 1.5;
}
.intro {
  color: var(--text-weak);
  border-bottom: 1px solid var(--border);
  input {
    border: 1px solid var(--vscode-input-border);
    background: var(--vscode-input-bg);
    border-radius: 3px;
    color: var(--text);
    padding: 4px 7px;
    font: inherit;
  }
}
.columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(230px, 41%);
  grid-template-rows: minmax(0, 1fr);
  flex: 1;
  min-height: 120px;
}
.covers,
.cover-detail {
  overflow: auto;
  scrollbar-gutter: stable;
}
.cover-row {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr);
  align-items: center;
  text-align: center;
  padding-inline: 4px 12px;
  border-bottom: 1px solid var(--border);
  box-sizing: border-box;
  input {
    accent-color: var(--accent);
  }
  &:hover {
    background: var(--hover);
  }
  &.current {
    background: color-mix(in srgb, var(--accent) 14%, var(--bg));
    box-shadow: inset 3px 0 var(--accent);
  }
}
.cover-info {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
  padding: 0;
  height: 100%;
  color: inherit;
  font: inherit;
  cursor: pointer;
  text-align: left;
  background: none;
  border: 0;
}
.identity > * {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
small,
.targets,
.empty {
  color: var(--text-weak);
  font-size: 11px;
}
small {
  margin-top: 4px;
}
.empty {
  text-align: center;
}
.thumb,
.picture {
  display: grid;
  place-items: center;
  aspect-ratio: 1;
  background: var(--bg-elev);
  color: var(--text-weak);
  img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
}
.cover-detail {
  background: var(--bg-chrome);
  border-left: 1px solid var(--border);
  padding: 14px;
  line-height: 1.5;
  overflow-wrap: anywhere;
  strong {
    color: var(--text-bright);
    font-size: 13px;
    display: block;
    text-align: center;
  }
}
.picture {
  width: min(100%, 240px, 32vh);
  margin: 0 auto 10px;
  border: 1px solid var(--border);
  span {
    padding: 12px;
    text-align: center;
  }
}
.source {
  padding: 10px 0;
}
.targets {
  padding-top: 10px;
  border-top: 1px solid var(--border);
  user-select: text;
  b {
    display: block;
    color: var(--text);
    margin-bottom: 4px;
  }
}
.dialog-footer {
  border-top: 1px solid var(--border);
  justify-content: flex-end;
  span:first-child {
    margin-right: auto;
  }
}
.warn {
  color: var(--warning-text);
}
:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
</style>
