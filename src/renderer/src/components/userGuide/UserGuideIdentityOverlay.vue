<script setup lang="ts">
import { onMounted, useTemplateRef } from 'vue'
import welcomeLogoAsset from '@renderer/assets/welcomeLogo.png?asset'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { t } from '@renderer/utils/translate'
import type { UserGuideAudience } from '@shared/userGuide'

const emit = defineEmits<{
  select: [audience: UserGuideAudience]
}>()

const welcomeLogo = welcomeLogoAsset
const shell = useTemplateRef<HTMLElement>('shell')
const firstChoice = useTemplateRef<HTMLButtonElement>('firstChoice')
useConfirmDialogPresence()
const { titleId, keepTabInDialog } = useScopedDialogFocus(shell, undefined, { focusShell: false })

onMounted(() => {
  firstChoice.value?.focus({ preventScroll: true })
})
</script>

<template>
  <div
    class="user-guide-identity-mask unselectable"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      ref="shell"
      class="user-guide-identity-shell"
      role="dialog"
      aria-modal="true"
      tabindex="-1"
      :aria-labelledby="titleId"
      @keydown.tab.capture="keepTabInDialog"
    >
      <img
        class="user-guide-identity-logo theme-icon"
        :src="welcomeLogo"
        width="72"
        height="72"
        alt=""
        draggable="false"
      />
      <div :id="titleId" class="user-guide-identity-title">
        {{ t('userGuide.identity.welcome') }}
      </div>
      <p class="user-guide-identity-line">{{ t('userGuide.identity.line1') }}</p>
      <p class="user-guide-identity-line">{{ t('userGuide.identity.line2') }}</p>
      <div class="user-guide-identity-actions">
        <button
          ref="firstChoice"
          class="user-guide-identity-choice"
          type="button"
          @click="emit('select', 'rekordbox')"
        >
          <span class="user-guide-identity-choice__title">{{
            t('userGuide.identity.rekordbox')
          }}</span>
          <span class="user-guide-identity-choice__desc">{{
            t('userGuide.identity.rekordboxDesc')
          }}</span>
        </button>
        <button class="user-guide-identity-choice" type="button" @click="emit('select', 'general')">
          <span class="user-guide-identity-choice__title">{{
            t('userGuide.identity.general')
          }}</span>
          <span class="user-guide-identity-choice__desc">{{
            t('userGuide.identity.generalDesc')
          }}</span>
        </button>
        <button
          class="user-guide-identity-choice user-guide-identity-choice--quiet"
          type="button"
          @click="emit('select', 'veteran')"
        >
          <span class="user-guide-identity-choice__title">{{
            t('userGuide.identity.veteran')
          }}</span>
          <span class="user-guide-identity-choice__desc">{{
            t('userGuide.identity.veteranDesc')
          }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.user-guide-identity-mask {
  position: fixed;
  inset: 0;
  z-index: var(--z-blocking-overlay);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  box-sizing: border-box;
  background: var(--user-guide-mask);
  backdrop-filter: blur(3px);
}

.user-guide-identity-shell {
  width: min(880px, 100%);
  max-height: calc(100vh - 48px);
  overflow-y: auto;
  padding: 28px 28px 24px;
  border: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  border-radius: 12px;
  background: var(--user-guide-panel);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.24);
  backdrop-filter: blur(16px);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.user-guide-identity-logo {
  width: 72px;
  height: 72px;
  object-fit: contain;
}

.user-guide-identity-title {
  font-size: 20px;
  font-weight: 600;
  color: var(--text);
  text-align: center;
}

.user-guide-identity-line {
  margin: 0;
  max-width: 520px;
  font-size: 13px;
  line-height: 1.55;
  color: var(--text-weak);
  text-align: center;
}

.user-guide-identity-actions {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin-top: 12px;
}

.user-guide-identity-choice {
  appearance: none;
  font: inherit;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 132px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--bg);
  color: var(--text);
  text-align: left;
  cursor: pointer;
}

.user-guide-identity-choice:hover {
  border-color: var(--accent);
  background: var(--hover);
}

.user-guide-identity-choice:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

@media (max-width: 720px) {
  .user-guide-identity-actions {
    grid-template-columns: minmax(0, 1fr);
  }
}

.user-guide-identity-choice--quiet {
  opacity: 0.92;
}

.user-guide-identity-choice__title {
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
}

.user-guide-identity-choice__desc {
  font-size: 12px;
  line-height: 1.55;
  color: var(--text-weak);
}
</style>
