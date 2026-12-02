<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import hotkeys from 'hotkeys-js'
import { v4 as uuidV4 } from 'uuid'
import utils from '../utils/utils'
import { t } from '@renderer/utils/translate'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import BubbleBox from './bubbleBox.vue'
import NeteaseCredentialForm from './NeteaseCredentialForm.vue'
import {
  isNeteaseSocialMethod,
  neteaseLoginMethods,
  type NeteaseLoginMethod
} from '@shared/neteaseLogin'

const props = defineProps<{
  provider?: 'netease' | 'qqmusic'
  onSuccess: () => void
  onCancel: () => void
}>()

const isQq = props.provider === 'qqmusic'
const channel = ref<NeteaseLoginMethod | 'qqmusic'>(isQq ? 'qqmusic' : 'app')
const qrMode = computed(() => isQq || channel.value === 'app')
const credentialMethod = computed(() =>
  !isQq && (channel.value === 'sms' || channel.value === 'email') ? channel.value : null
)
const webPending = ref(false)
const channelOptions = computed(() =>
  isQq
    ? [
        { value: 'qqmusic', label: t('qqMusic.app') },
        { value: 'qq', label: t('qqMusic.phoneQq') },
        { value: 'wechat', label: t('qqMusic.wechat') }
      ]
    : neteaseLoginMethods.map((value) => ({ value, label: t('netease.methods.' + value) }))
)
const scanApp = computed(() =>
  isQq
    ? channelOptions.value.find((option) => option.value === channel.value)?.label
    : t('netease.scanApp')
)
const dialogElement = ref<HTMLElement | null>(null)
const closeAnchor = ref<HTMLElement | null>(null)
let previousFocus: HTMLElement | null = null

function keepFocus(event: KeyboardEvent) {
  const elements = dialogElement.value?.querySelectorAll<HTMLElement>(
    'button:not(:disabled), input:not(:disabled):not([type=radio]), input[type=radio]:checked'
  )
  if (!elements?.length) return
  const first = elements[0]
  const last = elements[elements.length - 1]
  if (
    event.shiftKey &&
    (document.activeElement === first || document.activeElement === dialogElement.value)
  ) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

const prefix = isQq ? 'qqmusic' : 'netease'
let generation = 0
let disposed = false
let polling = false
const uuid = uuidV4()
const { dialogVisible, closeWithAnimation } = useDialogTransition()

const qrDataUrl = ref('')
const status = ref<'loading' | 'ready' | 'scanned' | 'expired' | 'failed'>('loading')
const message = ref('')
const ticket = ref('')
let timer: ReturnType<typeof setInterval> | null = null

/** 官网首页：给不了解网易云音乐的用户一个了解入口，不做下载引导。 */
const OFFICIAL_SITE_URL = 'https://music.163.com'
const openOfficialSite = () => {
  window.electron.ipcRenderer.send(
    'openLocalBrowser',
    isQq ? 'https://y.qq.com/' : OFFICIAL_SITE_URL
  )
}

const clearTimer = () => {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
}

const close = (ok: boolean) => {
  if (disposed) return
  disposed = true
  cancelTicket()
  clearTimer()
  closeWithAnimation(() => {
    if (ok) props.onSuccess()
    else props.onCancel()
  })
}

const cancel = () => {
  close(false)
}

const succeed = () => {
  close(true)
}

const cancelTicket = () => {
  if (ticket.value)
    void window.electron.ipcRenderer.invoke(`${prefix}:login-cancel`, ticket.value).catch(() => {})
  ticket.value = ''
}
const startPolling = () => {
  clearTimer()
  timer = setInterval(async () => {
    if (!ticket.value || polling || disposed) return
    const request = generation
    polling = true
    try {
      const result = (await window.electron.ipcRenderer.invoke(`${prefix}:login-poll`, {
        unikey: ticket.value
      })) as { code: number }
      if (request !== generation || disposed) return
      if (result?.code === 804) {
        clearTimer()
        webPending.value = false
        message.value = t('netease.webClosed')
        return
      }
      if (result?.code === 802) status.value = 'scanned'
      if (result?.code === 800) {
        status.value = 'expired'
        clearTimer()
      }
      if (result?.code === 803) {
        status.value = 'ready'
        clearTimer()
        succeed()
      }
    } catch (error) {
      if (request !== generation || disposed) return
      status.value = 'failed'
      webPending.value = false
      message.value = error instanceof Error ? error.message : t('netease.loginFailed')
      clearTimer()
    } finally {
      polling = false
    }
  }, 2000)
}

const openWeb = async () => {
  if (!ticket.value || webPending.value || disposed) return
  const request = generation
  webPending.value = true
  message.value = ''
  try {
    await window.electron.ipcRenderer.invoke('netease:login-web', ticket.value)
    if (request === generation && !disposed) startPolling()
  } catch (error) {
    if (request !== generation || disposed) return
    webPending.value = false
    message.value = error instanceof Error ? error.message : String(error)
  }
}
const startLogin = async () => {
  clearTimer()
  const request = ++generation
  cancelTicket()
  webPending.value = false
  qrDataUrl.value = ''
  status.value = 'loading'
  message.value = ''
  try {
    const result = (await window.electron.ipcRenderer.invoke(`${prefix}:login-start`, {
      channel: channel.value
    })) as {
      unikey: string
      qrDataUrl?: string
    }
    if (request !== generation || disposed) {
      if (result.unikey)
        void window.electron.ipcRenderer
          .invoke(`${prefix}:login-cancel`, result.unikey)
          .catch(() => {})
      return
    }
    ticket.value = String(result?.unikey || '')
    qrDataUrl.value = String(result?.qrDataUrl || '')
    status.value = ticket.value && (!qrMode.value || qrDataUrl.value) ? 'ready' : 'failed'
    if (status.value === 'ready' && qrMode.value) startPolling()
    else if (ticket.value && isNeteaseSocialMethod(channel.value)) await openWeb()
  } catch (error) {
    if (request !== generation || disposed) return
    status.value = 'failed'
    message.value = error instanceof Error ? error.message : t('netease.loginFailed')
  }
}

onMounted(() => {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  dialogElement.value?.focus()
  hotkeys('Esc', uuid, () => {
    cancel()
  })
  utils.setHotkeysScpoe(uuid)
  void startLogin()
})

onUnmounted(() => {
  disposed = true
  cancelTicket()
  clearTimer()
  utils.delHotkeysScope(uuid)
  if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
})
</script>

<template>
  <div class="dialog unselectable" :class="{ 'dialog-visible': dialogVisible }">
    <section
      ref="dialogElement"
      v-dialog-drag="'.dialog-title'"
      class="inner music-login"
      :class="{ 'is-qq': isQq }"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="uuid"
      tabindex="-1"
      @keydown.tab="keepFocus"
      @keydown.esc.stop.prevent="cancel"
    >
      <header class="dialog-title login-header">
        <span class="brand-mark" aria-hidden="true"></span>
        <h2 :id="uuid">{{ t(isQq ? 'qqMusic.login' : 'netease.login') }}</h2>
        <span ref="closeAnchor" class="close-anchor">
          <button
            type="button"
            class="close-button"
            :aria-label="t('netease.loginClose')"
            @click="cancel"
          >
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15" /></svg>
          </button>
        </span>
        <BubbleBox :dom="closeAnchor" :title="t('netease.loginClose')" shortcut="Esc" />
      </header>
      <div class="login-layout">
        <div class="method-column">
          <fieldset>
            <legend>{{ t(isQq ? 'qqMusic.scanWith' : 'netease.loginMethod') }}</legend>
            <div class="methods">
              <label v-for="option in channelOptions" :key="option.value" class="method">
                <input
                  v-model="channel"
                  type="radio"
                  :name="uuid"
                  :value="option.value"
                  @change="startLogin"
                />
                <span>{{ option.label }}</span>
                <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-8" /></svg>
              </label>
            </div>
          </fieldset>
          <button type="button" class="text-action site-link" @click="openOfficialSite">
            {{ t('netease.loginOfficialLink') }}
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 15 15 5M6 5h9v9" /></svg>
          </button>
        </div>

        <div class="login-content">
          <div v-if="qrMode" class="qr-pane">
            <p class="scan-instruction">{{ t('netease.scanWithApp', { app: scanApp }) }}</p>
            <div class="qr-square" :class="{ 'with-code': status === 'ready' }">
              <img
                v-if="status === 'ready' && qrDataUrl"
                :src="qrDataUrl"
                :alt="t('netease.qrLabel')"
                draggable="false"
              />
              <div v-else class="qr-state" role="status">
                <span v-if="status === 'loading'" class="spinner"></span>
                <svg
                  v-else-if="status === 'scanned'"
                  viewBox="0 0 32 32"
                  aria-hidden="true"
                  class="state-icon confirmed"
                >
                  <rect x="8" y="2" width="16" height="28" rx="4" />
                  <path d="m12 15 3 3 6-6m-7 14h4" />
                </svg>
                <svg v-else viewBox="0 0 32 32" aria-hidden="true" class="state-icon">
                  <circle cx="16" cy="16" r="12" />
                  <path v-if="status === 'expired'" d="M16 9v8l5 3" />
                  <path v-else d="M16 10v7m0 4v.1" />
                </svg>
                <span>{{
                  t(
                    {
                      loading: 'netease.loginLoading',
                      scanned: 'netease.loginScanned',
                      expired: 'netease.loginExpired',
                      failed: 'netease.loginFailed',
                      ready: 'netease.qrLabel'
                    }[status]
                  )
                }}</span>
              </div>
            </div>
            <div class="qr-actions">
              <span v-if="status === 'ready'" class="waiting" role="status">{{
                t('netease.awaitScan')
              }}</span>
              <button
                v-if="status !== 'loading'"
                type="button"
                class="text-action refresh"
                @click="startLogin"
              >
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <path d="M16.5 8a6.5 6.5 0 1 0-.6 6M16.5 3.8V8H12" />
                </svg>
                {{ t('netease.loginRefresh') }}
              </button>
            </div>
          </div>
          <div v-else-if="status === 'failed' && !webPending" class="web-pane">
            <p>{{ t('netease.loginFailed') }}</p>
            <button type="button" class="primary" @click="startLogin">
              {{ t('netease.retry') }}
            </button>
          </div>
          <NeteaseCredentialForm
            v-else-if="credentialMethod && !webPending"
            :key="credentialMethod"
            :method="credentialMethod"
            :ticket="ticket"
            @success="succeed"
            @error="message = $event"
            @web="openWeb"
          />
          <div v-else class="web-pane">
            <svg class="state-icon" viewBox="0 0 32 32" aria-hidden="true">
              <rect x="3" y="5" width="26" height="22" rx="3" />
              <path d="M3 11h26m-9 11 4-4m-4 0h4v4" />
            </svg>
            <p v-if="webPending" role="status">{{ t('netease.webPending') }}</p>
            <button v-else type="button" class="primary" :disabled="!ticket" @click="openWeb">
              {{ t('netease.openProvider', { method: t('netease.methods.' + channel) }) }}
            </button>
          </div>
          <p v-if="message" class="feedback selectable" role="status">{{ message }}</p>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.dialog .music-login {
  --brand: #ff8793;
  --brand-ink: #221218;
  --brand-tint: color-mix(in srgb, var(--brand) 12%, var(--bg-elev));
  position: relative;
  width: 548px;
  overflow: auto;
  overscroll-behavior: contain;
  border-radius: 14px;
  background: var(--bg-elev);
  box-shadow: 0 16px 52px #0003;
}
.dialog .is-qq {
  --brand: #70d8aa;
  --brand-ink: #09291c;
}
:global(.theme-light .dialog .music-login) {
  --brand: #ad2944;
  --brand-ink: #fff;
}
:global(.theme-light .dialog .music-login.is-qq) {
  --brand: #126b4a;
  --brand-ink: #fff;
}
.music-login svg {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.65;
  stroke-linecap: round;
  stroke-linejoin: round;
  flex: none;
}
.login-header {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 18px 18px 17px 22px;
  border-bottom: 1px solid var(--border);
}
.brand-mark {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  flex: none;
  color: var(--brand);
  background: var(--brand-tint);
  border-radius: 10px;
}
.brand-mark::before {
  content: '';
  width: 24px;
  height: 24px;
  background: currentColor;
  mask: url('@renderer/assets/netease.svg') center / contain no-repeat;
}
.is-qq .brand-mark::before {
  mask: none;
  background: url('@renderer/assets/qqMusic.ico') center / contain no-repeat;
}
.login-header h2 {
  margin: 0;
  color: var(--text);
  font-size: 19px;
  font-weight: 650;
  line-height: 1.3;
}
.close-anchor {
  margin-inline-start: auto;
  flex: none;
}
.music-login button {
  appearance: none;
  font: inherit;
  cursor: pointer;
}
.close-button,
.text-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  background: transparent;
  color: var(--text-weak);
}
.close-button {
  width: 30px;
  height: 30px;
  border-radius: 6px;
}
.close-button svg {
  width: 16px;
  height: 16px;
}
.close-button:hover {
  background: var(--hover);
  color: var(--text);
}
.login-layout {
  display: grid;
  grid-template-columns: 192px minmax(0, 1fr);
}
.method-column {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 20px;
  background: color-mix(in srgb, var(--bg) 72%, var(--bg-elev));
  border-inline-end: 1px solid var(--border);
  padding: 21px 12px 16px;
}
.method-column fieldset {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.method-column legend {
  margin: 0 0 9px;
  padding: 0 10px;
  color: var(--text-weak);
  font-size: 12px;
}
.methods {
  display: grid;
  gap: 3px;
}
.method {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-height: 32px;
  padding: 3px 10px;
  box-sizing: border-box;
  border-radius: 6px;
  font-size: 13px;
  color: var(--text);
  cursor: pointer;
}
.method input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}
.method svg {
  width: 14px;
  height: 14px;
  visibility: hidden;
}
.method:hover {
  background: var(--hover);
}
.method:has(input:checked) {
  color: var(--brand);
  background: var(--brand-tint);
  font-weight: 600;
}
.method:has(input:checked) svg {
  visibility: visible;
}
.music-login button:focus-visible,
.method:has(input:focus-visible) {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}
.music-login .text-action {
  gap: 5px;
  border-radius: 3px;
  padding: 3px 0;
  font-size: 12px;
}
.text-action:hover {
  color: var(--text);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.text-action svg {
  width: 13px;
  height: 13px;
}
.site-link {
  align-self: flex-start;
  margin: auto 10px 0;
}
.login-content {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  min-width: 0;
  min-height: 305px;
  box-sizing: border-box;
  padding: 20px 25px;
}
.qr-pane {
  display: grid;
  justify-items: center;
  gap: 12px;
  width: 100%;
}
.scan-instruction {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  text-align: center;
}
.qr-square {
  display: grid;
  place-items: center;
  width: min(196px, 100%);
  aspect-ratio: 1;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--bg);
  overflow: hidden;
}
.qr-square.with-code {
  background: white;
}
.qr-square img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: contain;
  image-rendering: pixelated;
}
.qr-state,
.web-pane {
  display: grid;
  justify-items: center;
  gap: 14px;
  padding: 15px;
  text-align: center;
  color: var(--text-weak);
  font-size: 13px;
}
.web-pane p {
  margin: 0;
}
.state-icon {
  width: 32px;
  height: 32px;
}
.confirmed {
  color: var(--brand);
}
.spinner {
  width: 21px;
  height: 21px;
  border: 2px solid var(--border);
  border-top-color: var(--brand);
  border-radius: 50%;
  animation: spin 1s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(1turn);
  }
}
@media (prefers-reduced-motion: reduce) {
  .spinner {
    animation: none;
  }
}
.qr-actions {
  width: min(196px, 100%);
  min-height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}
.waiting {
  font-size: 12px;
  color: var(--text-weak);
  margin-inline-end: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.waiting::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--brand);
}
.web-pane .primary {
  border: 0;
  border-radius: 6px;
  padding: 8px 12px;
  background: var(--brand);
  color: var(--brand-ink);
  font-weight: 600;
}
.web-pane .primary:disabled {
  opacity: 0.55;
}
.feedback {
  align-self: stretch;
  margin: 10px 0 0;
  padding: 8px 10px;
  background: var(--bg);
  border-inline-start: 2px solid var(--border);
  font-size: 12px;
  overflow-wrap: anywhere;
}
@media (max-width: 520px) {
  .login-layout {
    grid-template-columns: 1fr;
  }
  .method-column {
    padding: 12px 16px;
    gap: 8px;
    border-inline-end: 0;
    border-bottom: 1px solid var(--border);
  }
  .method-column legend {
    padding: 0;
  }
  .methods {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .method {
    padding: 4px 6px;
    justify-content: center;
    text-align: center;
  }
  .method svg {
    display: none;
  }
  .site-link {
    margin: 0;
  }
  .login-content {
    min-height: 0;
    padding: 20px;
  }
}
</style>
