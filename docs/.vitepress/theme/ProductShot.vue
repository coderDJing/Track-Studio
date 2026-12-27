<script setup lang="ts">
import { computed } from 'vue'
import { useData, withBase } from 'vitepress'
import { type Screen, previewSizes, previewSources, workspaceImages } from '../workspaceImages'

const props = defineProps<{ kind: Screen; alt: string; detail?: 'tags' | 'sync' }>()
const { localeIndex } = useData()
const en = computed(() => localeIndex.value === 'en')
const images = computed(() => workspaceImages(withBase('/assets/'), en.value, props.kind))
const sizes = computed(() => {
  if (props.detail === 'sync') return '(max-width: 760px) 153vw, min(74vw, 920px)'
  if (props.detail === 'tags') return '(max-width: 760px) 195vw, min(93vw, 1160px)'
  return props.kind === 'library' || props.kind === 'mix' ? previewSizes : undefined
})
</script>

<template>
  <div class="product-shot" :class="detail ? ['detail', detail] : 'shot-' + kind">
    <!-- Only the visible theme's lazy image loads. The head preloads the matching hero. -->
    <a
      v-for="(url, theme) in images"
      :key="theme"
      :class="theme + '-only'"
      :href="url"
      target="_blank"
      rel="noopener"
      :aria-label="(en ? 'Open full-size screenshot of ' : '查看原图，') + alt"
    >
      <img
        :src="url"
        :srcset="previewSources(url)"
        :sizes="sizes"
        :alt="alt"
        loading="lazy"
        :fetchpriority="kind === 'library' && !detail ? 'high' : 'auto'"
      />
      <span aria-hidden="true" class="expand">
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M14 4h6v6m0-6-7 7M4 14v6h6m-6 0 7-7" />
        </svg>
      </span>
    </a>
  </div>
</template>

<style scoped>
.product-shot {
  --inset: clamp(4px, 0.7vw, 10px);
  --radius: clamp(7px, 1vw, 14px);
  position: relative;
  padding: var(--inset);
  border-radius: calc(var(--radius) + var(--inset));
  background: linear-gradient(155deg, #ffffff82, #8995c222);
  box-shadow:
    0 0 0 1px #0f10331c,
    0 28px 68px -24px #21254c40;
}
.dark .product-shot {
  background: linear-gradient(155deg, #ffffff26, #ffffff0b);
  box-shadow:
    0 0 0 1px #ffffff45,
    0 32px 72px -16px #000a;
}
.product-shot a {
  position: relative;
  display: block;
  border-radius: var(--radius);
  overflow: hidden;
  cursor: zoom-in;
  background: var(--waveform-bg);
  box-shadow: 0 0 0 1px #15173426;
}
.dark .product-shot .light-only,
html:not(.dark) .product-shot .dark-only {
  display: none;
}
.product-shot img {
  display: block;
  width: 100%;
  height: auto;
  aspect-ratio: 5 / 3;
}
.shot-smart img {
  aspect-ratio: 420 / 429;
}
.shot-paste img {
  aspect-ratio: 620 / 413;
}
.shot-video img {
  aspect-ratio: 524 / 446;
}
.shot-quality img {
  aspect-ratio: 480 / 707;
}
.shot-wheel img {
  aspect-ratio: 520 / 589;
}
/* The full dialog opens on click. Frame just the color wheel in the story. */
.home-root .product-shot.shot-wheel {
  padding: 0;
  background: none;
  border-radius: 50%;
  box-shadow: 0 0 0 1px var(--rule);
}
.home-root .shot-wheel::before {
  position: absolute;
  inset: 3%;
  border-radius: 50%;
  content: '';
  background: conic-gradient(#3286f4, #bb39db, #f98c59, #6dd883, #3286f4);
  filter: blur(60px);
  opacity: 0.27;
  pointer-events: none;
}
.home-root .shot-wheel a {
  border-radius: 50%;
  aspect-ratio: 1;
}
.home-root .shot-wheel img {
  position: absolute;
  width: 129%;
  max-width: none;
  left: -14.5%;
  top: -27.2%;
}
.home-root .shot-wheel .expand {
  inset: auto 50% 22%;
  transform: translateX(50%);
}
.shot-energy img {
  aspect-ratio: 1312 / 1050;
}
.shot-order img,
.shot-bridge img {
  aspect-ratio: 1640 / 1012;
}
.shot-stem img {
  aspect-ratio: 780 / 566;
}
.shot-dedup img {
  aspect-ratio: 400 / 192;
}
.shot-usb img {
  aspect-ratio: 865 / 179;
}
.expand {
  position: absolute;
  right: 12px;
  bottom: 12px;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  background: #10121dd9;
  color: white;
  border: 1px solid #ffffff47;
  border-radius: 50%;
  opacity: 0;
}
a:hover .expand,
a:focus-visible .expand {
  opacity: 1;
}
@media (hover: none) {
  .expand {
    opacity: 1;
    right: 6px;
    bottom: 6px;
    width: 26px;
    height: 26px;
  }
  .expand svg {
    width: 14px;
  }
}
.product-shot.detail {
  padding: 0;
  border-radius: 16px;
  overflow: hidden;
  box-shadow: none;
  background: linear-gradient(126deg, #8cadff, #6e6ae8 60%, #c6bcff);
}
.product-shot.sync {
  background: linear-gradient(126deg, #b093f2, #be619f 65%, #ffadc2);
}
.dark .product-shot.tags {
  background: linear-gradient(126deg, #6173c3, #24204a 82%);
}
.dark .product-shot.sync {
  background: linear-gradient(126deg, #96466e, #301833 82%);
}
.detail a {
  margin: 9% 0 0 8%;
  border-radius: 10px 0 0;
  aspect-ratio: 2.1;
  box-shadow:
    0 0 0 1px #ffffff47,
    0 10px 36px #0004;
}
.detail img {
  max-width: none;
  position: absolute;
  width: 233%;
  left: -52.3%;
  top: 0;
  transform: translateY(-56%);
}
/* Show both decks from the top controls through the lower EQ row. */
.sync img {
  width: 183.7%;
  left: 0;
  transform: translateY(-8.7%);
}
</style>
