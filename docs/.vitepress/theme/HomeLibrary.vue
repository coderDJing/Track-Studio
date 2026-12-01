<script setup lang="ts">
import { computed, ref } from 'vue'
import { useData } from 'vitepress'
import { DEMO_LIBRARY_SONGS } from './app/demoLibrarySongs'
import DemoSongList from './app/DemoSongList.vue'
import DemoViewport from './app/DemoViewport.vue'

const { localeIndex } = useData()
const en = computed(() => localeIndex.value === 'en')
const curated = ref(new Set<string>())
const showCurated = ref(false)
const selected = ref('')
const message = ref('')
const songs = computed(() =>
  DEMO_LIBRARY_SONGS.filter((song) => curated.value.has(song.filePath) === showCurated.value)
)
const current = computed(
  () => songs.value.find((song) => song.filePath === selected.value) ?? songs.value[0]
)
const chooseLibrary = (value: boolean) => {
  showCurated.value = value
  selected.value = ''
  message.value = ''
}
const move = () => {
  const song = current.value
  if (!song) return
  if (showCurated.value) curated.value.delete(song.filePath)
  else curated.value.add(song.filePath)
  const destination = showCurated.value
    ? en.value
      ? 'Filter'
      : '筛选库'
    : en.value
      ? 'Curated'
      : '精选库'
  message.value = en.value
    ? `${song.title} moved to ${destination}.`
    : `《${song.title}》已移入${destination}。`
}
const next = () => {
  const index = songs.value.findIndex((song) => song.filePath === current.value?.filePath)
  selected.value = songs.value[(index + 1) % songs.value.length].filePath
}
</script>

<template>
  <div class="lib-demo">
    <div class="lib-tabs" role="group" :aria-label="en ? 'Demo libraries' : '演示曲库'">
      <button :aria-pressed="!showCurated" @click="chooseLibrary(false)">
        {{ en ? 'Filter' : '筛选库' }} <b>{{ DEMO_LIBRARY_SONGS.length - curated.size }}</b>
      </button>
      <button :aria-pressed="showCurated" @click="chooseLibrary(true)">
        {{ en ? 'Curated' : '精选库' }} <b>{{ curated.size }}</b>
      </button>
    </div>
    <div class="list-stage">
      <DemoViewport v-if="songs.length" :width="790" :height="216">
        <DemoSongList
          :playlist="songs"
          :selection="current?.filePath"
          :column-keys="['index', 'waveformPreview', 'title', 'bpm', 'energyScore', 'key']"
          @select="selected = $event"
        />
      </DemoViewport>
      <p v-else class="empty-bin">
        {{
          showCurated
            ? en
              ? 'Move a track here from Filter.'
              : '从筛选库挑一首歌移到这里。'
            : en
              ? 'All tracks are now in Curated.'
              : '这一批都已移入精选库。'
        }}
      </p>
    </div>
    <div class="lib-tools">
      <div v-if="current" class="song-actions">
        <button class="action-small" @click="move">
          {{
            showCurated
              ? en
                ? 'Return to Filter'
                : '移回筛选库'
              : en
                ? 'Move to Curated'
                : '移入精选库'
          }}
        </button>
        <button v-if="songs.length > 1" class="text-control" @click="next">
          {{ en ? 'Select next' : '选下一首' }}
        </button>
      </div>
      <span aria-live="polite">{{ message || current?.title }}</span>
    </div>
  </div>
</template>
