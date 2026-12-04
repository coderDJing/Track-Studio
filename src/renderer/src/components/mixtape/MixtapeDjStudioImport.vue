<script setup lang="ts">
import { buildDjStudioArrangement } from '@shared/djStudioArrangement'
import type { ArrangementChanges } from '@shared/mixtapeSampleClips'
import { computed, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import emitter from '@renderer/utils/mitt'
import type { DjStudioAudio, DjStudioProject, DjStudioTrack } from '@shared/mixtapeDjStudio'

const props = defineProps<{
  playlist: string
  disabled: boolean
  commit: (change: ArrangementChanges) => Promise<boolean>
}>()
const emit = defineEmits<{ message: [string] }>()
const { t, locale } = useI18n()
const dialog = ref<HTMLDialogElement>()
const busy = ref(false)
const projects = shallowRef<DjStudioProject[]>([])
const selected = ref('')
const tracks = shallowRef<DjStudioTrack[]>([])
const error = ref('')
const clipMode = ref(false)
const arrangement = computed(() =>
  buildDjStudioArrangement(tracks.value, () => crypto.randomUUID())
)
const omissions = computed(() => [...new Set(tracks.value.flatMap((t) => t.edit?.omissions ?? []))])
const ready = computed(() => tracks.value.filter((track) => track.audio))
const missing = computed(() => [
  ...new Map(tracks.value.filter((t) => !t.audio).map((t) => [t.key, t])).values()
])
const ipc = window.electron.ipcRenderer

async function selectProject(key: string) {
  clipMode.value = false
  selected.value = key
  tracks.value = []
  error.value = ''
  busy.value = true
  try {
    tracks.value = await ipc.invoke('mixtape:djstudio-tracks', key)
    clipMode.value =
      tracks.value.length > 0 &&
      tracks.value.every((t) => !!t.edit) &&
      (!!arrangement.value || missing.value.length > 0)
  } catch {
    error.value = 'readError'
  } finally {
    busy.value = false
  }
}

async function open() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const list: DjStudioProject[] | null = await ipc.invoke(
      'mixtape:djstudio-open',
      t('mixtape.djStudio.chooseFolder')
    )
    if (!list) return
    projects.value = list
    selected.value = ''
    tracks.value = []
    dialog.value?.showModal()
    if (list.length) await selectProject(list[0].key)
    else error.value = 'empty'
  } catch {
    error.value = 'folderError'
    projects.value = []
    tracks.value = []
    dialog.value?.showModal()
  } finally {
    busy.value = false
  }
}

async function locate(key: string) {
  busy.value = true
  error.value = ''
  try {
    const audio: DjStudioAudio | null = await ipc.invoke('mixtape:djstudio-locate')
    if (audio)
      tracks.value = tracks.value.map((track) => (track.key === key ? { ...track, audio } : track))
  } catch {
    error.value = 'audioError'
  } finally {
    busy.value = false
  }
}

async function apply() {
  if (busy.value || !ready.value.length) return
  const playlistId = props.playlist
  busy.value = true
  error.value = ''
  try {
    if (clipMode.value) {
      const project = arrangement.value
      if (!project) return
      const { clips, clock } = project
      const before = await ipc.invoke('mixtape:project:get-bpm-envelope', { playlistId })
      if (playlistId !== props.playlist || props.disabled) return
      const change: ArrangementChanges = {
        order: [],
        transition: { layout: [], automation: [] },
        orderClock: { before, after: clock },
        positions: [],
        samples: clips.map((after) => ({ id: after.id, before: null, after }))
      }
      if (!(await props.commit(change))) {
        error.value = 'saveError'
        return
      }
      dialog.value?.close()
      emit('message', t('mixtape.djStudio.arranged', { count: clips.length }))
      return
    }
    const items = tracks.value.flatMap(({ audio, hotCues, memoryCues }) =>
      audio
        ? [
            {
              filePath: audio.filePath,
              info: {
                title: audio.title,
                artist: audio.artist,
                duration: audio.duration,
                hotCues,
                memoryCues
              }
            }
          ]
        : []
    )
    const result = await ipc.invoke('mixtape:append', { playlistId, items })
    if (!result.inserted) {
      error.value = result.skippedNoBpm ? 'noBpm' : 'saveError'
      return
    }
    dialog.value?.close()
    emit(
      'message',
      t('mixtape.djStudio.done', {
        count: result.inserted,
        skipped: tracks.value.length - result.inserted
      })
    )
    emitter.emit('playlistContentChanged', { uuids: [playlistId] })
  } catch {
    error.value = 'saveError'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <button type="button" class="entry" :disabled="busy || disabled" @click.stop="open">
    {{ t('mixtape.djStudio.entry') }}
  </button>
  <Teleport to="body">
    <dialog
      ref="dialog"
      :aria-label="t('mixtape.djStudio.entry')"
      @cancel="busy && $event.preventDefault()"
    >
      <h2>{{ t('mixtape.djStudio.entry') }}</h2>

      <select
        v-if="projects.length"
        :value="selected"
        :aria-label="t('mixtape.djStudio.project')"
        :disabled="busy"
        @change="selectProject(($event.target as HTMLSelectElement).value)"
      >
        <option v-for="p in projects" :key="p.key" :value="p.key">
          {{ p.name }} · {{ t('mixtape.djStudio.trackCount', { count: p.count }) }}
        </option>
      </select>
      <fieldset v-if="tracks.some((track) => track.edit)">
        <label
          ><input
            name="dj-studio-import-mode"
            type="radio"
            :checked="clipMode"
            :disabled="busy || (!arrangement && !missing.length)"
            @change="clipMode = true"
          />{{ t('mixtape.djStudio.clips') }}</label
        >
        <label
          ><input
            name="dj-studio-import-mode"
            type="radio"
            :checked="!clipMode"
            :disabled="busy"
            @change="clipMode = false"
          />{{ t('mixtape.djStudio.songs') }}</label
        >
      </fieldset>
      <p v-if="tracks.length">
        {{ t(clipMode ? 'mixtape.djStudio.clipScope' : 'mixtape.djStudio.scope') }}
      </p>
      <p v-if="clipMode && omissions.length">
        {{
          t('mixtape.djStudio.omitted', {
            items: omissions
              .map((k) => t('mixtape.djStudio.omit.' + k))
              .join(locale.startsWith('zh') ? '、' : ', ')
          })
        }}
      </p>
      <p v-if="!arrangement && !missing.length && tracks.some((track) => track.edit)">
        {{ t('mixtape.djStudio.unsupported') }}
      </p>
      <ol v-if="tracks.length">
        <li v-for="(track, i) in tracks" :key="i">
          <span>{{ track.audio?.title || track.location }}</span>
          <button v-if="!track.audio" :disabled="busy" @click="locate(track.key)">
            {{ t('mixtape.djStudio.locate') }}
          </button>
        </li>
      </ol>
      <p v-if="error" role="alert">{{ t('mixtape.djStudio.' + error) }}</p>
      <p v-else-if="busy" role="status">{{ t('mixtape.loading') }}</p>
      <p v-else-if="missing.length" role="status">
        {{
          t(clipMode ? 'mixtape.djStudio.locateAll' : 'mixtape.djStudio.missing', {
            count: tracks.length - ready.length
          })
        }}
      </p>
      <footer>
        <button :disabled="busy" @click="dialog?.close()">{{ t('common.cancel') }}</button>
        <button
          v-if="projects.length"
          class="apply"
          :disabled="busy || !ready.length || (clipMode && !arrangement)"
          @click="apply"
        >
          {{
            t(clipMode ? 'mixtape.djStudio.applyClips' : 'mixtape.djStudio.apply', {
              count: ready.length
            })
          }}
        </button>
      </footer>
    </dialog>
  </Teleport>
</template>

<style scoped>
.entry {
  pointer-events: auto;
  color: var(--accent);
  background: transparent;
  border: 0;
  padding: 4px 6px;
  font: inherit;
  cursor: pointer;
}
.entry:hover {
  text-decoration: underline;
}
dialog {
  box-sizing: border-box;
  width: min(420px, 90vw);
  max-height: 85vh;
  overflow: auto;
  padding: 18px;
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text);
  background: var(--bg-elev);
  box-shadow: 0 12px 38px var(--mixtape-menu-shadow);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.5;
}
dialog::backdrop {
  background: var(--mixtape-menu-shadow);
}
h2 {
  font-size: 16px;
  margin: 0 0 8px;
}
p {
  margin: 8px 0 12px;
  color: var(--text-secondary);
}
select,
dialog button {
  color: inherit;
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 4px;
  font: inherit;
  padding: 4px 8px;
}
fieldset {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  padding: 0;
  margin: 12px 0;
  border: 0;
}
label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
input {
  accent-color: var(--accent);
}
select {
  width: 100%;
}
ol {
  max-height: 32vh;
  overflow: auto;
  padding-inline-start: 30px;
  margin: 10px 0;
}
li {
  padding: 4px;
  overflow-wrap: anywhere;
}
li button {
  margin-left: 8px;
}
footer {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 16px;
}
dialog button {
  cursor: pointer;
}
dialog button:hover:enabled {
  background: var(--hover);
}
dialog button.apply {
  color: var(--accent);
  border-color: var(--accent);
}
button:disabled {
  opacity: 0.55;
  cursor: default;
}
</style>
