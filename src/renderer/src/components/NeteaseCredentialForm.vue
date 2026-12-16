<script setup lang="ts">
import { nextTick, onUnmounted, ref } from 'vue'
import { t } from '@renderer/utils/translate'

const props = defineProps<{ method: 'sms' | 'email'; ticket: string }>()
const emit = defineEmits<{ success: []; error: [message: string]; web: [] }>()
const codeInput = ref<HTMLInputElement | null>(null)
const submitButton = ref<HTMLButtonElement | null>(null)
const sendButton = ref<HTMLButtonElement | null>(null)
const phone = ref('')
const country = ref('86')
const email = ref('')
const password = ref('')
const code = ref('')
const busy = ref(false)
const cooldown = ref(0)
let timer: ReturnType<typeof setInterval> | undefined
let mounted = true
function fail(error: unknown) {
  if (mounted) emit('error', error instanceof Error ? error.message : String(error))
}
async function send() {
  if (!props.ticket || busy.value || cooldown.value) return
  const hadFocus = document.activeElement === sendButton.value
  busy.value = true
  try {
    await window.electron.ipcRenderer.invoke('netease:login-sms', {
      unikey: props.ticket,
      country: country.value,
      phone: phone.value
    })
    if (!mounted) return
    emit('error', '')
    cooldown.value = 60
    timer = setInterval(() => {
      if (--cooldown.value <= 0) clearInterval(timer)
    }, 1000)
  } catch (error) {
    fail(error)
  } finally {
    busy.value = false
    if (mounted && hadFocus) {
      await nextTick()
      if (mounted && document.activeElement === document.body) {
        ;(cooldown.value > 0 ? codeInput.value : sendButton.value)?.focus({ preventScroll: true })
      }
    }
  }
}
async function submit() {
  if (!props.ticket || busy.value) return
  const hadSubmitFocus = document.activeElement === submitButton.value
  busy.value = true
  try {
    const fields =
      props.method === 'sms'
        ? { country: country.value, phone: phone.value, code: code.value }
        : { email: email.value, password: password.value }
    const result = await window.electron.ipcRenderer.invoke('netease:login-submit', {
      unikey: props.ticket,
      ...fields
    })
    if (mounted && result.code === 803) emit('success')
  } catch (error) {
    fail(error)
  } finally {
    busy.value = false
    if (mounted && hadSubmitFocus) {
      await nextTick()
      if (mounted && document.activeElement === document.body) {
        submitButton.value?.focus({ preventScroll: true })
      }
    }
  }
}
onUnmounted(() => {
  mounted = false
  clearInterval(timer)
  password.value = ''
  code.value = ''
})
</script>
<template>
  <form class="credentials" @submit.prevent="submit">
    <template v-if="method === 'sms'">
      <div class="phone-line">
        <label
          >{{ t('netease.countryCode')
          }}<input
            v-model.trim="country"
            inputmode="tel"
            autocomplete="tel-country-code"
            maxlength="4"
            required
        /></label>
        <label
          >{{ t('netease.phoneNumber')
          }}<input
            v-model.trim="phone"
            type="tel"
            autocomplete="tel-national"
            maxlength="15"
            required
        /></label>
      </div>
      <label
        >{{ t('netease.smsCode') }}
        <span class="code-line"
          ><input
            ref="codeInput"
            v-model.trim="code"
            inputmode="numeric"
            autocomplete="one-time-code"
            maxlength="8"
            required
          />
          <button
            ref="sendButton"
            type="button"
            :disabled="busy || !ticket || !phone || cooldown > 0"
            @click="send"
          >
            {{ cooldown ? t('netease.resendAfter', { seconds: cooldown }) : t('netease.sendCode') }}
          </button></span
        >
      </label>
    </template>
    <template v-else>
      <label
        >{{ t('netease.emailAddress')
        }}<input v-model.trim="email" type="email" autocomplete="username" required
      /></label>
      <label
        >{{ t('netease.password')
        }}<input v-model="password" type="password" autocomplete="current-password" required
      /></label>
    </template>
    <button ref="submitButton" type="submit" :disabled="busy || !ticket">
      {{ t('netease.signIn') }}
    </button>
    <button type="button" class="web-option" :disabled="busy || !ticket" @click="emit('web')">
      {{ t('netease.useWebsite') }}
    </button>
  </form>
</template>
<style scoped>
.credentials {
  display: grid;
  gap: 12px;
  width: 100%;
  max-width: 270px;
  align-self: center;
}
.credentials label {
  display: grid;
  gap: 6px;
  min-width: 0;
  color: var(--text-weak);
  font-size: 13px;
}
.phone-line,
.code-line {
  display: grid;
  grid-template-columns: 68px 1fr;
  gap: 8px;
}
.code-line {
  grid-template-columns: 1fr auto;
}
.credentials input,
.credentials button {
  box-sizing: border-box;
  font: inherit;
  color: var(--text);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 6px;
  min-height: 35px;
  padding: 4px 8px;
}
.credentials input {
  min-width: 0;
  width: 100%;
}
.credentials button {
  cursor: pointer;
}
.credentials button:enabled:hover {
  background: var(--hover);
}
.credentials button[type='submit'] {
  background: var(--brand);
  color: var(--brand-ink);
  border: 0;
  font-weight: 600;
}
.credentials button[type='submit']:enabled:hover {
  background: color-mix(in srgb, var(--brand) 88%, var(--text));
}
.credentials button:disabled {
  opacity: 0.55;
  cursor: default;
}
.credentials :is(input, button):focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 1px;
}
.credentials .web-option {
  border: none;
  background: transparent;
  color: var(--text-weak);
  font-size: 12px;
}
</style>
