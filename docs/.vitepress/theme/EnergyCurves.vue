<script setup lang="ts">
defineProps<{ driving: string; curve: string }>()

// Equal 16-beat windows from the v18 analysis of the two bundled demo tracks.
// Use the same 0–100 vertical scale and fit each song to its own duration.
const tracks = [
  {
    title: 'Tell Me What You Want',
    drive: 84,
    scores: [
      53, 54, 53, 58, 69, 70, 70, 70, 75, 77, 79, 79, 74, 72, 73, 65, 39, 37, 42, 53, 71, 78, 76,
      69, 74, 78, 79, 76, 65, 61, 61, 52, 26, 13
    ]
  },
  {
    title: 'I Want Your Soul',
    drive: 77,
    scores: [
      59, 59, 64, 70, 71, 73, 74, 61, 24, 16, 23, 31, 39, 53, 71, 76, 77, 76, 75, 74, 70, 61, 31,
      23, 29, 32, 34, 37, 48, 68, 75, 76, 77, 77, 76, 74, 68, 66, 64, 62, 59, 58
    ]
  }
]

function line(scores: number[]) {
  return scores
    .map(
      (score, i) =>
        (i === 0 ? 'M' : 'L') + Math.round((400 * i) / (scores.length - 1)) + ' ' + (100 - score)
    )
    .join(' ')
}
</script>

<template>
  <figure v-for="(track, i) in tracks" :key="track.title" class="energy-curve">
    <figcaption>
      {{ track.title }}
      <span
        >{{ driving }} <b>{{ track.drive }}</b></span
      >
    </figcaption>
    <svg
      viewBox="0 0 400 100"
      preserveAspectRatio="none"
      role="img"
      :aria-label="track.title + ' · ' + curve"
    >
      <defs>
        <linearGradient :id="'energy-fill-' + i" x1="0" x2="0" y1="0" y2="1">
          <stop stop-color="currentColor" stop-opacity=".4" />
          <stop offset="1" stop-color="currentColor" stop-opacity="0" />
        </linearGradient>
      </defs>
      <path :d="line(track.scores) + ' V100 H0 Z'" :fill="'url(#energy-fill-' + i + ')'" />
      <path
        :d="line(track.scores)"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        vector-effect="non-scaling-stroke"
        stroke-linejoin="round"
      />
    </svg>
  </figure>
</template>

<style scoped>
.energy-curve {
  margin: 24px 0 0;
  color: #365bcf;
}
.energy-curve + .energy-curve {
  margin-top: 16px;
  color: #b83176;
}
.dark .energy-curve {
  color: #839fff;
}
.dark .energy-curve + .energy-curve {
  color: #f292c6;
}
figcaption {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
  color: var(--mid);
  font-weight: 590;
  font-size: clamp(14px, 1.2vw, 17px);
  line-height: 1.45;
}
span {
  color: var(--sub);
  font-size: 13px;
  font-weight: 460;
  white-space: nowrap;
}
b {
  font-size: 16px;
  color: var(--ink);
  margin-left: 2px;
}
svg {
  margin-top: 4px;
  width: 100%;
  height: 50px;
  overflow: visible;
}
</style>
