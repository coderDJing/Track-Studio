<script setup lang="ts">
import tracks from './app/studioSessions.json'

defineProps<{ en: boolean }>()
</script>

<template>
  <section
    id="music-credits"
    class="music-credits site-width"
    aria-labelledby="music-credits-title"
  >
    <h2 id="music-credits-title">{{ en ? 'Music credits' : '演示曲目与授权' }}</h2>
    <p>
      {{ en ? 'Music by Kevin MacLeod' : '音乐作者 Kevin MacLeod' }}
      (<a href="https://incompetech.com/">incompetech.com</a>) ·
      <a href="https://creativecommons.org/licenses/by/4.0/" rel="license">CC BY 4.0</a>
    </p>
    <p>
      {{
        en
          ? 'Track Studio analyzed these recordings to produce the waveforms, beat grids and stem previews shown here.'
          : 'Track Studio 分析了以下录音，生成页面中展示的波形、节拍网格与分轨预览。'
      }}
    </p>
    <ul :aria-label="en ? 'Original recordings' : '原始录音'">
      <li v-for="track in tracks" :key="track.isrc">
        <a :href="`https://incompetech.com/music/royalty-free/index.html?isrc=${track.isrc}`">
          {{ track.title }}
        </a>
        <time v-if="track.uploaded" :datetime="track.uploaded">{{
          track.uploaded.slice(0, 4)
        }}</time>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.music-credits {
  border-top: 1px solid var(--rule);
  padding-block: 24px;
  color: var(--sub);
  font-size: 14px;
  line-height: 1.65;
  scroll-margin-top: 80px;
}
.music-credits h2 {
  color: var(--ink);
  font-size: 17px;
  font-weight: 650;
  margin-bottom: 4px;
}
.music-credits ul {
  display: flex;
  flex-wrap: wrap;
  gap: 3px 16px;
  padding: 0;
  margin: 6px 0 0;
  list-style: none;
}
.music-credits a {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.music-credits a:hover {
  color: var(--brand);
}
.music-credits time {
  margin-inline-start: 4px;
  font-size: 12px;
}
</style>
