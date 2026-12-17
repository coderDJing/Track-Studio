<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useLatestRelease } from './useLatestRelease'

defineProps<{ en: boolean }>()
const { winUrl, macUrl, platform, refresh } = useLatestRelease()
onMounted(refresh)
const systems = computed(() => {
  const win = { name: 'Windows', url: winUrl.value }
  const mac = { name: 'macOS', url: macUrl.value }
  return platform.value === 'mac' ? [mac, win] : [win, mac]
})
</script>

<template>
  <div class="downloads">
    <a
      v-for="{ name, url } in systems"
      :key="name"
      :href="url"
      target="_blank"
      rel="nofollow noopener"
    >
      <svg v-if="name === 'Windows'" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M1 1h10.2v10.2H1zm11.8 0H23v10.2H12.8zM1 12.8h10.2V23H1zm11.8 0H23V23H12.8z" />
      </svg>
      <svg v-else viewBox="2 2 20 20" aria-hidden="true">
        <path
          d="M17.057 12.781c.032 2.588 2.254 3.462 2.287 3.477-.025.065-.338 1.15-1.118 2.273-.679.973-1.381 1.94-2.486 1.96-1.087.02-1.391-.651-2.629-.651-1.241 0-1.609.63-2.67.67-1.1.04-1.766-.02-2.527-1.12-1.554-2.245-2.657-6.333-1.055-9.09.795-1.373 2.215-2.248 3.76-2.268 1.171-.025 2.212.748 2.927.748.717 0 1.98-.923 3.342-.782.572.022 2.181.23 3.213 1.731-.082.051-1.922 1.112-1.902 3.33zm-2.404-7.334c.615-.747 1.026-1.783.912-2.821-.892.036-1.972.593-2.612 1.341-.571.659-1.072 1.716-.938 2.731.996.078 2.016-.491 2.638-1.251z"
        />
      </svg>
      <span v-if="en"
        ><span class="long-label">Download</span><span class="short-label">Get</span> for
        {{ name }}</span
      >
      <span v-else>下载 {{ name }} 版</span>
    </a>
  </div>
</template>

<style scoped>
.downloads {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
}
.downloads a {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  height: 52px;
  padding-inline: 26px;
  border-radius: 30px;
  border: 1px solid color-mix(in srgb, var(--ink) 24%, transparent);
  background: color-mix(in srgb, var(--ink) 8%, var(--page));
  color: var(--ink);
  font-weight: 590;
  font-size: 16px;
  letter-spacing: -0.02em;
  white-space: nowrap;
}
.downloads a:first-child {
  background: var(--ink);
  color: var(--page);
}
.downloads a:hover {
  background: color-mix(in srgb, var(--ink) 15%, var(--page));
  border-color: var(--sub);
}
.downloads a:first-child:hover {
  background: color-mix(in srgb, var(--ink) 88%, var(--page));
}
.downloads svg {
  width: 19px;
  height: 19px;
  fill: currentColor;
}
.short-label {
  display: none;
}
@media (max-width: 575px) {
  .short-label {
    display: inline;
  }
  .long-label {
    display: none;
  }
  .downloads {
    gap: 9px;
  }
  .downloads a {
    height: 46px;
    gap: 7px;
    padding-inline: clamp(12px, 3.7vw, 22px);
    font-size: 14px;
  }
  .downloads:lang(en) a {
    font-size: clamp(13px, 3.5vw, 14px);
    padding-inline: 3.5vw;
  }
  .downloads svg {
    width: 16px;
    height: 16px;
  }
}
@media (max-width: 359px) {
  .downloads {
    flex-direction: column;
  }
  .downloads a {
    min-width: 200px;
  }
}
</style>
