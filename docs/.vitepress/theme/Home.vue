<script setup lang="ts">
import { computed, ref } from 'vue'
import { useData, withBase } from 'vitepress'
import DownloadButtons from './DownloadButtons.vue'
import EnergyCurves from './EnergyCurves.vue'
import HomeWaves from './HomeWaves.vue'
import MusicCredits from './MusicCredits.vue'
import ProductShot from './ProductShot.vue'
import PracticeLinks from './PracticeLinks.vue'
import { practiceNotes } from './practiceContent'
import { zhHome, enHome } from './homeContent'
import { useLatestRelease } from './useLatestRelease'
import './home.css'
import './workflows.css'

const { isDark, localeIndex } = useData()
const { version } = useLatestRelease()
const en = computed(() => localeIndex.value === 'en')
const t = computed(() => (en.value ? enHome : zhHome))
const local = (path: string) => withBase((en.value ? '/en' : '') + path)
const features = (section = '') => local('/features' + (section ? '#' + section : ''))
const github = 'https://github.com/coderDJing/Track-Studio'
const menuOpen = ref(false)
// The five SET modes in the order shown by the auto-order dialog.
const flows = [
  'M2 17 Q14 15 24 17 T46 17 T68 16',
  'M2 28 C18 27 24 23 36 17 S57 5 68 4',
  'M2 4 C18 5 25 9 36 15 S54 27 68 28',
  'M2 28 C26 26 31 4 46 4 S60 17 68 24',
  'M2 27 C15 27 13 12 22 12 S33 24 40 22 S52 3 59 4 Q64 4 68 12'
]
</script>

<template>
  <div class="home-root" @keydown.esc="menuOpen = false">
    <header class="masthead">
      <div class="masthead-inner">
        <a class="wordmark" :href="local('/')">
          <svg
            viewBox="0 0 32 32"
            width="32"
            height="32"
            fill="none"
            stroke="currentColor"
            stroke-width="3.4"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M3 12v8m6.5-13v18M16 3v26m6.5-22v18M29 12v8" />
          </svg>
          Track Studio
        </a>
        <div class="site-tools">
          <a :href="github" target="_blank" rel="noopener" aria-label="GitHub">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path
                d="M12 .297c-6.63 0-12 5.373-12 12c0 5.303 3.438 9.8 8.205 11.385c.6.113.82-.258.82-.577c0-.285-.01-1.04-.015-2.04c-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729c1.205.084 1.838 1.236 1.838 1.236c1.07 1.835 2.809 1.305 3.495.998c.108-.776.417-1.305.76-1.605c-2.665-.3-5.466-1.332-5.466-5.93c0-1.31.465-2.38 1.235-3.22c-.135-.303-.54-1.523.105-3.176c0 0 1.005-.322 3.3 1.23c.96-.267 1.98-.399 3-.405c1.02.006 2.04.138 3 .405c2.28-1.552 3.285-1.23 3.285-1.23c.645 1.653.24 2.873.12 3.176c.765.84 1.23 1.91 1.23 3.22c0 4.61-2.805 5.625-5.475 5.92c.42.36.81 1.096.81 2.22c0 1.606-.015 2.896-.015 3.286c0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
              />
            </svg>
          </a>
          <button type="button" @click="isDark = !isDark">
            <span class="vpi-moon" aria-hidden="true"></span>
            <span class="vpi-sun" aria-hidden="true"></span>
            <span class="visually-hidden to-dark">{{ t.appearance[0] }}</span>
            <span class="visually-hidden to-light">{{ t.appearance[1] }}</span>
          </button>
          <a
            class="locale"
            :href="withBase(en ? '/' : '/en/')"
            :lang="en ? 'zh-CN' : 'en'"
            :aria-label="en ? '简体中文' : 'English'"
          >
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="10" />
              <ellipse cx="12" cy="12" rx="4.5" ry="10" />
              <path d="M2 12h20" /></svg
            >{{ en ? '中文' : 'EN' }}
          </a>
          <button
            class="nav-toggle"
            type="button"
            :aria-label="en ? 'Menu' : '菜单'"
            :aria-expanded="menuOpen"
            aria-controls="site-nav"
            @click="menuOpen = !menuOpen"
          >
            <svg
              viewBox="0 0 24 24"
              width="22"
              height="22"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              aria-hidden="true"
            >
              <path :d="menuOpen ? 'M5 5l14 14M19 5L5 19' : 'M2 8h20M2 16h20'" />
            </svg>
          </button>
        </div>
        <nav
          id="site-nav"
          :class="{ open: menuOpen }"
          @click="menuOpen = false"
          :aria-label="en ? 'Navigation' : '导航'"
        >
          <a href="#mixtape">Mixtape Studio</a>
          <a href="#energy">{{ t.nav.energy }}</a>
          <a href="#order">{{ t.nav.order }}</a>
          <a href="#library">{{ t.nav.library }}</a>
          <a href="#collection">{{ t.collection.title }}</a>
          <a href="#gig">{{ t.gig.title }}</a>
          <a :href="features()">{{ t.nav.features }}</a>
          <a href="#download">{{ t.nav.download }}</a>
        </nav>
      </div>
    </header>
    <main @click="menuOpen = false">
      <section class="hero">
        <div class="hero-copy">
          <HomeWaves />
          <h1>Track Studio</h1>
          <p>{{ t.intro }}</p>
          <DownloadButtons :en="en" />
        </div>
        <div class="site-width" id="workflow">
          <ProductShot kind="library" :alt="t.libraryAlt" />
        </div>
      </section>

      <section id="mixtape" class="site-width record">
        <div class="story-heading">
          <div>
            <h2>Mixtape Studio</h2>
            <div class="mix-links">
              <a href="#stem">{{ t.stem.label }} <span aria-hidden="true">↓</span></a>
              <a href="#publish">{{ t.mix.video }} <span aria-hidden="true">↓</span></a>
            </div>
          </div>
          <p>{{ t.mix.detail }}</p>
        </div>
        <ProductShot kind="mix" :alt="t.mix.alt" />
        <div class="outcomes">
          <div>
            <h3>{{ t.transition.title }}</h3>
            <p>{{ t.transition.body }}</p>
          </div>
          <div>
            <h3>{{ t.mix.title }}</h3>
            <p>{{ t.mix.body }}</p>
          </div>
        </div>
        <PracticeLinks class="studio-notes" :notes="practiceNotes.studio" />
      </section>

      <div id="sources" class="partners site-width">
        <span>{{ t.compatible }}</span>
        <a v-for="[name, anchor] in t.sources" :key="name" :href="features(anchor)">{{ name }}</a>
      </div>

      <section class="site-width spotlight" id="energy">
        <div class="story">
          <span class="kicker">{{ t.energy.label }}</span>
          <h2>{{ t.energy.title }}<br />{{ t.energy.question }}</h2>
          <p>{{ t.energy.body }}</p>
          <EnergyCurves :curve="t.energy.curve" :driving="t.energy.driving" />
          <a class="more" :href="features(t.energy.anchor)"
            >{{ t.energy.more }} <span aria-hidden="true">→</span></a
          >
        </div>
        <ProductShot kind="energy" :alt="t.energy.alt" />
      </section>

      <section class="site-width spotlight" id="order">
        <div class="story">
          <span class="kicker">{{ t.order.label }}</span>
          <h2>{{ t.order.title }}</h2>
          <p>{{ t.order.body }}</p>
          <p>{{ t.order.lock }}</p>
          <a class="more" :href="features(t.order.anchor)"
            >{{ t.order.more }} <span aria-hidden="true">→</span></a
          >
        </div>
        <div class="plan">
          <ProductShot kind="order" :alt="t.order.alt" />
          <ul class="flows">
            <li v-for="(mode, i) in t.order.modes" :key="mode">
              <svg aria-hidden="true" viewBox="0 0 70 32" fill="none">
                <path
                  :d="flows[i]"
                  stroke="currentColor"
                  stroke-width="2.4"
                  stroke-linecap="round"
                />
              </svg>
              {{ mode }}
            </li>
          </ul>
        </div>
      </section>

      <section class="site-width spotlight" id="bridge">
        <div class="story">
          <span class="kicker">{{ t.bridge.label }}</span>
          <h2>{{ t.bridge.title }}</h2>
          <p>{{ t.bridge.body }}</p>
          <p>{{ t.bridge.preview }}</p>
          <a class="more" :href="features('set-bridge')"
            >{{ t.bridge.more }} <span aria-hidden="true">→</span></a
          >
        </div>
        <ProductShot kind="bridge" :alt="t.bridge.alt" />
      </section>

      <div class="site-width highlights" id="library">
        <section>
          <ProductShot kind="library" detail="tags" :alt="t.library.alt" />
          <h2>{{ t.library.title }}</h2>
          <p>{{ t.library.body }}</p>
        </section>
        <section id="decks">
          <ProductShot kind="library" detail="sync" :alt="t.decks.alt" />
          <h2>{{ t.decks.title }}</h2>
          <p>{{ t.decks.body }}</p>
        </section>
      </div>

      <section id="harmony" class="site-width feature-pair">
        <div>
          <h2>{{ t.harmony.title }}</h2>
          <PracticeLinks class="stack" :notes="practiceNotes.harmony" />
        </div>
        <ProductShot kind="wheel" :alt="t.harmony.alt" />
      </section>

      <section id="collection" class="chapter collection">
        <div class="site-width">
          <h2>{{ t.collection.title }}</h2>
          <PracticeLinks :notes="practiceNotes.discovery" />
          <div class="feature-pair smart">
            <div class="story">
              <h3>{{ t.collection.lead }}</h3>
              <p>{{ t.collection.body }}</p>
              <p>{{ t.collection.note }}</p>
              <a class="more" :href="features('smart-playlists')"
                >{{ t.collection.more }} <span aria-hidden="true">→</span></a
              >
            </div>
            <ProductShot kind="smart" :alt="t.collection.alt" />
          </div>
          <PracticeLinks :notes="practiceNotes.organize" />
        </div>
      </section>

      <section id="quality" class="site-width feature-pair">
        <div>
          <h2>{{ t.quality.title }}</h2>
          <PracticeLinks class="stack" :notes="practiceNotes.quality" />
          <a class="more" :href="local('/guides/playlist-deduplication')"
            >{{ t.quality.more }} <span aria-hidden="true">→</span></a
          >
        </div>
        <ProductShot kind="quality" :alt="t.quality.alt" />
      </section>

      <section id="gig" class="site-width chapter gig">
        <div class="feature-pair">
          <div class="story">
            <span class="kicker">{{ t.gig.title }}</span>
            <h2>{{ t.gig.lead }}</h2>
            <p>{{ t.gig.body }}</p>
            <p>{{ t.gig.note }}</p>
            <a class="more" :href="features('paste-set')"
              >{{ t.gig.more }} <span aria-hidden="true">→</span></a
            >
          </div>
          <ProductShot kind="paste" :alt="t.gig.alt" />
        </div>
        <PracticeLinks :notes="practiceNotes.gig" />
      </section>

      <section id="booth" class="chapter drives">
        <div class="site-width">
          <div class="story-heading">
            <h2>{{ t.drives.title }}</h2>
            <div class="story">
              <p>{{ t.drives.body }}</p>
              <a class="more" :href="local('/guides/rekordbox-usb')"
                >{{ t.drives.more }} <span aria-hidden="true">→</span></a
              >
            </div>
          </div>
          <ProductShot kind="usb" :alt="t.drives.alt" />
          <PracticeLinks :notes="practiceNotes.drive" />
          <h2 class="platform-title">{{ t.drives.libraries }}</h2>
          <PracticeLinks class="platforms" :notes="practiceNotes.libraries" />
        </div>
      </section>

      <section id="stem" class="site-width spotlight">
        <div class="story">
          <span class="kicker">{{ t.stem.label }}</span>
          <h2>{{ t.stem.title }}</h2>
          <p>{{ t.stem.body }}</p>
          <p>{{ t.stem.export }}</p>
          <a class="more" :href="features(t.stem.anchor)"
            >{{ t.stem.more }} <span aria-hidden="true">→</span></a
          >
        </div>
        <ProductShot kind="stem" :alt="t.stem.alt" />
      </section>
      <section id="publish" class="chapter publish">
        <div class="site-width">
          <div class="feature-pair">
            <div class="story">
              <h2>{{ t.video.title }}</h2>
              <p>{{ t.video.body }}</p>
              <p>{{ t.video.note }}</p>
              <a class="more" :href="features('audio-buses')"
                >{{ t.video.more }} <span aria-hidden="true">→</span></a
              >
            </div>
            <ProductShot kind="video" :alt="t.video.alt" />
          </div>
          <PracticeLinks :notes="practiceNotes.deliver" />
        </div>
      </section>
      <section class="site-width install" id="download">
        <h2>{{ t.download }}</h2>
        <p>{{ t.support }}</p>
        <DownloadButtons :en="en" />
        <a class="more directory" :href="features()"
          >{{ t.all }} <span aria-hidden="true">→</span></a
        >
        <a class="release" :href="github + '/releases'">{{ version }} {{ t.release }}</a>
      </section>
    </main>
    <footer class="site-width">
      <div class="bottom-links">
        <span>© 2026 Track Studio</span>
        <a :href="features()">{{ t.nav.features }}</a>
        <a id="dedup" :href="local('/guides/playlist-deduplication')">{{ t.dedup }}</a>
        <a id="usb" :href="local('/guides/rekordbox-usb')">{{ t.usb }}</a>
        <a :href="github + '/blob/main/LICENSE'">{{ t.license }}</a>
        <a :href="github">GitHub</a>
      </div>
      <MusicCredits :en="en" />
    </footer>
  </div>
</template>
