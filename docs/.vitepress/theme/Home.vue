<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watchEffect } from 'vue'
import { useData, withBase } from 'vitepress'
import { useRuntimeStore } from '@renderer/stores/runtime'
import DownloadButtons from './DownloadButtons.vue'
import HomeWorkspace from './HomeWorkspace.vue'
import HomeStageLights from './HomeStageLights.vue'
import HomeStudy from './HomeStudy.vue'
import MusicCredits from './MusicCredits.vue'
import HomeCueRail from './HomeCueRail.vue'
import DemoViewport from './app/DemoViewport.vue'
import { zhHome, enHome } from './homeContent'
import { workspaceImages } from '../workspaceImages'
import './home.css'
import './homeMobile.css'
import './homeMotion.css'
import './homeLighting.css'

const Library = defineAsyncComponent(() => import('./HomeLibrary.vue'))
const Decks = defineAsyncComponent(() => import('./app/DemoHorizontalShell.vue'))
const { isDark, localeIndex } = useData()
const runtime = useRuntimeStore()
const en = computed(() => localeIndex.value === 'en')
const t = computed(() => (en.value ? enHome : zhHome))
// SSR 和首次水合共用浅色资源，挂载后读取访客保存的外观。
const mounted = ref(false)
const darkAssets = computed(() => mounted.value && isDark.value)
const libraryImages = computed(() => workspaceImages(withBase('/assets/'), en.value, 'library'))
const mixImages = computed(() => workspaceImages(withBase('/assets/'), en.value, 'mix'))
const mixImage = computed(() => mixImages.value[darkAssets.value ? 'dark' : 'light'])
const featureUrl = (anchor?: string) => withBase(t.value.features + (anchor ? '#' + anchor : ''))
const stepIds = ['mixtape', 'library', 'decks', 'sources']
const home = ref<HTMLElement>()
const libraryEl = ref<HTMLElement | null>(null)
const deckEl = ref<HTMLElement | null>(null)
const libraryReady = ref(false)
const deckReady = ref(false)
let observer: IntersectionObserver | undefined
let chapterObserver: IntersectionObserver | undefined
onMounted(() => {
  mounted.value = true
  watchEffect(() => {
    runtime.setting.themeMode = isDark.value ? 'dark' : 'light'
  })
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        if (entry.target === libraryEl.value) libraryReady.value = true
        if (entry.target === deckEl.value) deckReady.value = true
        observer?.unobserve(entry.target)
      }
    },
    { rootMargin: '320px' }
  )
  if (libraryEl.value) observer.observe(libraryEl.value)
  if (deckEl.value) observer.observe(deckEl.value)
  chapterObserver = new IntersectionObserver((entries, observer) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      entry.target.classList.add('chapter-visible')
      observer.unobserve(entry.target)
    }
  })
  home.value
    ?.querySelectorAll('.story-copy, .story-wide-head, .study-text, .install')
    .forEach((chapter) => chapterObserver?.observe(chapter))
})
onUnmounted(() => {
  observer?.disconnect()
  chapterObserver?.disconnect()
})
</script>

<template>
  <div ref="home" class="home-root">
    <header class="site-bar">
      <div class="site-width site-bar-inner">
        <a class="site-brand" :href="withBase(en ? '/en/' : '/')"
          ><img :src="withBase('/assets/icon.webp')" width="32" height="32" alt="" />Track Studio</a
        >
        <nav :aria-label="en ? 'Navigation' : '导航'">
          <a class="nav-work" href="#workflow">{{ t.nav[0] }}</a
          ><a :href="featureUrl()">{{ t.nav[1] }}</a
          ><a class="nav-download" href="#download">{{ t.nav[2] }}</a>
          <a class="locale" :href="withBase(en ? '/' : '/en/')" :lang="en ? 'zh-CN' : 'en'">{{
            en ? '中文' : 'EN'
          }}</a>
          <button
            class="theme-switch"
            type="button"
            :aria-label="t.appearance[darkAssets ? 1 : 0]"
            @click="isDark = !isDark"
          >
            <svg
              viewBox="0 0 24 24"
              width="19"
              height="19"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              aria-hidden="true"
            >
              <template v-if="darkAssets">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2" />
              </template>
              <path v-else d="M20.5 14a8.7 8.7 0 0 1-10.6-10.6A8.8 8.8 0 1 0 20.5 14Z" />
            </svg>
          </button>
        </nav>
      </div>
    </header>
    <main>
      <section class="showcase">
        <HomeStageLights :en="en" :ready="mounted" />
        <div class="site-width workspace-layout">
          <div class="hero-head" :class="{ 'hero-head-en': en }">
            <h1>
              <span>{{ t.title[0] }}</span
              ><span>{{ t.title[1] }}</span>
            </h1>
            <div class="intro">
              <p>{{ t.intro }}</p>
              <DownloadButtons
                :windows-label="t.win"
                :mac-label="t.mac"
                :other-prefix="t.or"
                :mobile-hint="en ? 'Available for Windows and macOS' : '适用于 Windows 和 macOS'"
              />
            </div>
          </div>
          <HomeWorkspace
            :en="en"
            :dark="darkAssets"
            :ready="mounted"
            :library="libraryImages"
            :mix="mixImages"
            :steps="t.steps"
            :alt="t.heroAlt"
          />
        </div>
      </section>
      <HomeCueRail :ids="stepIds" :steps="[...t.steps, en ? 'Libraries' : '外部曲库']" :en="en" />
      <section id="mixtape" class="site-width story mix-story">
        <div class="story-wide-head">
          <div>
            <div class="story-label"><span class="cue-mark cue-0">A</span>{{ t.steps[0] }}</div>
            <h2>{{ t.set.title }}</h2>
          </div>
          <div class="mix-head-copy">
            <p>{{ t.set.body }}</p>
            <a class="detail-link" :href="featureUrl(t.mixAnchor)">{{ t.set.link }}</a>
          </div>
        </div>
        <a
          class="mix-image"
          :href="mixImage"
          target="_blank"
          rel="noopener"
          :aria-label="t.original + ' · Mixtape'"
          ><img :src="mixImage" :alt="t.heroAlt[1]" width="2400" height="1440" loading="eager"
        /></a>
        <dl class="mix-notes">
          <div v-for="[term, detail] in t.mixNotes" :key="term">
            <dt>{{ term }}</dt>
            <dd>{{ detail }}</dd>
          </div>
        </dl>
      </section>
      <section id="library" class="site-width story split-story">
        <div class="story-copy">
          <div class="story-label"><span class="cue-mark cue-1">B</span>{{ t.steps[1] }}</div>
          <h2>{{ t.library.title }}</h2>
          <p>{{ t.library.body }}</p>
        </div>
        <div ref="libraryEl" class="library-slot"><Library v-if="libraryReady" /></div>
      </section>
      <HomeStudy kind="dedup" :copy="t.dedup">
        <a
          class="detail-link"
          :href="withBase((en ? '/en' : '') + '/guides/playlist-deduplication')"
          >{{ en ? 'How to deduplicate a playlist' : '查看歌单去重步骤' }}</a
        >
      </HomeStudy>
      <section id="decks" class="deck-story">
        <div class="site-width story">
          <div class="story-wide-head">
            <div>
              <div class="story-label"><span class="cue-mark cue-2">C</span>{{ t.steps[2] }}</div>
              <h2>{{ t.decks.title }}</h2>
            </div>
            <p>{{ t.decks.body }}</p>
          </div>
          <figure ref="deckEl" class="deck-frame">
            <div class="deck-live">
              <DemoViewport v-if="deckReady" :width="1100" :height="372"><Decks /></DemoViewport>
            </div>
            <figcaption>
              <strong>{{ t.decks.label }}</strong
              ><span>{{ t.decks.note }}</span>
            </figcaption>
          </figure>
          <dl class="deck-notes">
            <div v-for="[term, detail] in t.deckNotes" :key="term">
              <dt>{{ term }}</dt>
              <dd>{{ detail }}</dd>
            </div>
          </dl>
        </div>
      </section>
      <HomeStudy kind="stem" :copy="t.stem" />
      <section id="sources" class="connections">
        <div class="site-width story">
          <div class="story-wide-head">
            <div>
              <div class="story-label">
                <span class="cue-mark cue-3">D</span>{{ en ? 'Libraries' : '外部曲库' }}
              </div>
              <h2>{{ t.explore }}</h2>
            </div>
            <a class="detail-link" :href="featureUrl()">{{ t.all }}</a>
          </div>
          <div class="library-links">
            <a v-for="item in t.integrations" :key="item[0]" :href="featureUrl(item[2])"
              ><h3>{{ item[0] }}</h3>
              <p>{{ item[1] }}</p></a
            >
          </div>
        </div>
      </section>
      <HomeStudy kind="usb" :copy="t.usb">
        <a class="detail-link" :href="withBase((en ? '/en' : '') + '/guides/rekordbox-usb')">{{
          en ? 'How to import a rekordbox USB playlist' : '查看 rekordbox U 盘歌单导入步骤'
        }}</a>
      </HomeStudy>
      <section class="connections">
        <div class="site-width story">
          <div class="story-wide-head">
            <h2>{{ t.cloudTitle }}</h2>
          </div>
          <div class="library-links">
            <a v-for="item in t.cloud" :key="item[0]" :href="featureUrl(item[2])"
              ><h3>{{ item[0] }}</h3>
              <p>{{ item[1] }}</p></a
            >
          </div>
        </div>
      </section>
      <section id="download" class="site-width install">
        <div>
          <h2>{{ t.finale }}</h2>
          <p>{{ t.support }}</p>
        </div>
        <DownloadButtons :windows-label="t.win" :mac-label="t.mac" :other-prefix="t.or" />
      </section>
      <MusicCredits :en="en" />
    </main>
    <footer class="site-width site-footer">
      <span>© 2026 Track Studio · {{ t.license }}</span
      ><a href="https://github.com/coderDJing/Track-Studio" rel="noopener" target="_blank"
        >GitHub</a
      >
    </footer>
  </div>
</template>
<style lang="scss">
@use './app/appScope.scss';
</style>
