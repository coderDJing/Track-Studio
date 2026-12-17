<script setup lang="ts">
import { computed } from 'vue'
import { useData, withBase } from 'vitepress'
import type { PracticeNote } from './practiceContent'

const { notes } = defineProps<{ notes: PracticeNote[] }>()
const { localeIndex } = useData()
const links = computed(() => {
  const en = localeIndex.value === 'en'
  const path = withBase(en ? '/en/features' : '/features')
  return notes.map((note) => {
    const [title, body] = en ? note.en : note.zh
    const id = typeof note.anchor === 'string' ? note.anchor : note.anchor[en ? 1 : 0]
    return { title, body, href: path + '#' + id }
  })
})
</script>
<template>
  <div class="practice-links">
    <a v-for="link in links" :key="link.title" :href="link.href">
      <h3>{{ link.title }} <span aria-hidden="true">↗</span></h3>
      <p>{{ link.body }}</p>
    </a>
  </div>
</template>
