<script setup lang="ts">
defineProps<{ en: boolean }>()

const tracks = [
  ['Club Diver', 'USUAN1200020'],
  ['Disco Medusae', 'USUAN1500041'],
  ['EDM Detection Mode', 'USUAN1500026'],
  ['Electrodoodle', 'USUAN1200079'],
  ['Ether Disco', 'USUAN1100237']
]
</script>

<template>
  <div id="music-credits" class="music-credits">
    <p>
      {{ en ? 'Waveforms and beat grids from music by' : '截图中的波形与拍格来自' }}
      <a href="https://incompetech.com/">Kevin MacLeod</a>
      {{ en ? 'under' : '的音乐，采用' }}
      <a href="https://creativecommons.org/licenses/by/4.0/" rel="license">CC BY 4.0</a>
      {{ en ? '' : '许可' }}
    </p>
    <ul :aria-label="en ? 'Music credits' : '曲目与授权'">
      <li v-for="[title, isrc] in tracks" :key="isrc">
        <a :href="'https://incompetech.com/music/royalty-free/index.html?isrc=' + isrc">{{
          title
        }}</a>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.music-credits {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 20px;
  padding-bottom: 40px;
  color: var(--sub);
  font-size: 12px;
  line-height: 1.7;
}
.music-credits ul {
  display: flex;
  gap: 4px 16px;
  flex-wrap: wrap;
  margin: 0;
  list-style: none;
  padding: 0;
}
.music-credits a:hover {
  color: var(--brand);
  text-decoration: underline;
}
</style>
