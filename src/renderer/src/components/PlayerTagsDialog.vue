<script setup lang="ts">
import { computed, nextTick, ref, onMounted, onUnmounted } from 'vue'
import { t } from '@renderer/utils/translate'
import BaseSelect from './BaseSelect.vue'
import SingleCheckbox from './singleCheckbox.vue'
import utils from '@renderer/utils/utils'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import {
  bindingTag,
  editTag,
  importTags,
  playerTagCatalog,
  playerTagGroups,
  runTagAction,
  tagBusy,
  tagDialog,
  tagError
} from '@renderer/composables/playerTags'
import { playerTagKeyAvailable, type PlayerTag } from '@shared/playerTags'
const scope = 'player-tags-dialog'
useConfirmDialogPresence()
const name = ref('')
const group = ref('')
const groupName = ref('')
const creatingGroup = ref(false)
const moving = ref<PlayerTag>()
const dialog = ref<HTMLDialogElement>()
const deleteTarget = ref<PlayerTag>()
const cancelDeleteButton = ref<HTMLButtonElement>()
const importButton = ref<HTMLButtonElement>()
const newGroupInput = ref<HTMLInputElement>()
const groupSelect = ref<HTMLDivElement>()
const newTagInput = ref<HTMLInputElement>()
const categories = computed(() => [
  ...new Set(['', ...playerTagGroups.value, ...playerTagCatalog.value.map((t) => t.category || '')])
])
const groupOptions = computed(() =>
  categories.value.map((value) => ({ value, label: value || t('myTags.local') }))
)
const previousFocus = typeof document !== 'undefined' ? document.activeElement : null
const isComposing = ref(false)
const modifierKeys = new Set(['Shift', 'Control', 'Alt', 'Meta'])
function pinCheckboxId(id: string) {
  return `player-tag-pin-${id}`
}
function close() {
  if (!tagBusy.value) tagDialog.value = false
}
async function cancelCreatingGroup() {
  creatingGroup.value = false
  await nextTick()
  newTagInput.value?.focus({ preventScroll: true })
}
async function cancelMoving() {
  moving.value = undefined
  await nextTick()
  newTagInput.value?.focus({ preventScroll: true })
}
function handleDialogCancel() {
  if (isComposing.value) return
  if (deleteTarget.value) void cancelDelete()
  else if (bindingTag.value) stopBinding(bindingTag.value)
  else if (creatingGroup.value) void cancelCreatingGroup()
  else if (moving.value) void cancelMoving()
  else close()
}
async function togglePin(tag: PlayerTag) {
  const previous = tag.pinned
  await runTagAction(() => editTag({ kind: 'pin', id: tag.id, pinned: !previous }))
  await nextTick()
  const input = dialog.value?.querySelector<HTMLInputElement>(
    `#${CSS.escape(pinCheckboxId(tag.id))}`
  )
  if (input) {
    const current = playerTagCatalog.value.find((item) => item.id === tag.id)
    if (current) input.checked = current.pinned
    input.focus({ preventScroll: true })
  }
}
async function askDelete(tag: PlayerTag) {
  bindingTag.value = ''
  tagError.value = ''
  deleteTarget.value = tag
  await nextTick()
  cancelDeleteButton.value?.focus()
}
async function cancelDelete() {
  if (tagBusy.value) return
  const id = deleteTarget.value?.id
  deleteTarget.value = undefined
  tagError.value = ''
  await nextTick()
  if (id)
    dialog.value?.querySelector<HTMLButtonElement>(`[data-delete-tag="${CSS.escape(id)}"]`)?.focus()
}
function confirmDelete() {
  const target = deleteTarget.value
  if (!target) return
  void runTagAction(async () => {
    await editTag({ kind: 'delete', id: target.id })
    deleteTarget.value = undefined
    await nextTick()
    newTagInput.value?.focus()
  })
}
function keydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || isComposing.value) {
    if (event.key === 'Escape') event.preventDefault()
    return
  }
  if (event.repeat) return
  if (event.key === 'Escape') {
    event.preventDefault()
    handleDialogCancel()
    return
  }
  if (!bindingTag.value || tagBusy.value || event.key === 'Tab' || modifierKeys.has(event.key)) {
    return
  }
  event.preventDefault()
  const clearing = event.key === 'Backspace' || event.key === 'Delete'
  const key = clearing ? '' : event.code.replace(/^Key/, '')
  if (
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.shiftKey ||
    (!clearing &&
      (!playerTagKeyAvailable(key) ||
        playerTagCatalog.value.some((t) => t.id !== bindingTag.value && t.key === key)))
  ) {
    tagError.value = t('myTags.conflict')
    return
  }
  const id = bindingTag.value
  void runTagAction(async () => {
    await editTag({ kind: 'key', id, key })
    bindingTag.value = ''
  }).then(async () => {
    await nextTick()
    dialog.value
      ?.querySelector<HTMLButtonElement>(`[data-bind-tag="${CSS.escape(id)}"]`)
      ?.focus({ preventScroll: true })
  })
}
async function add() {
  if (
    typeof document !== 'undefined' &&
    typeof HTMLButtonElement !== 'undefined' &&
    document.activeElement instanceof HTMLButtonElement
  ) {
    dialog.value?.focus({ preventScroll: true })
  }
  await runTagAction(async () => {
    if (creatingGroup.value) {
      const next = groupName.value.trim()
      await editTag({ kind: 'addGroup', name: next })
      group.value = next
      groupName.value = ''
      creatingGroup.value = false
    } else if (moving.value) {
      await editTag({ kind: 'move', id: moving.value.id, category: group.value })
      moving.value = undefined
    } else {
      await editTag({ kind: 'add', name: name.value, category: group.value })
      name.value = ''
    }
  })
  await nextTick()
  if (
    typeof document !== 'undefined' &&
    (document.activeElement === document.body || document.activeElement === dialog.value)
  ) {
    if (creatingGroup.value) newGroupInput.value?.focus({ preventScroll: true })
    else if (moving.value) {
      groupSelect.value
        ?.querySelector<HTMLElement>('[role="combobox"]')
        ?.focus({ preventScroll: true })
    } else {
      newTagInput.value?.focus({ preventScroll: true })
    }
  }
}
async function handleImport() {
  dialog.value?.focus({ preventScroll: true })
  await runTagAction(importTags)
  await nextTick()
  if (
    typeof document !== 'undefined' &&
    (document.activeElement === document.body || document.activeElement === dialog.value)
  ) {
    importButton.value?.focus({ preventScroll: true })
  }
}
function startBinding(id: string) {
  bindingTag.value = id
  tagError.value = ''
}
function stopBinding(id: string) {
  if (bindingTag.value !== id || tagBusy.value) return
  bindingTag.value = ''
  tagError.value = ''
}
async function startGroup() {
  bindingTag.value = ''
  creatingGroup.value = true
  await nextTick()
  newGroupInput.value?.focus()
}
async function startMove(tag: PlayerTag) {
  bindingTag.value = ''
  creatingGroup.value = false
  moving.value = tag
  group.value = tag.category || ''
  await nextTick()
  groupSelect.value?.querySelector<HTMLElement>('[role="combobox"]')?.focus()
}
onMounted(() => {
  utils.setHotkeysScpoe(scope)
  dialog.value?.showModal()
})
onUnmounted(() => {
  utils.delHotkeysScope(scope)
  if (
    typeof HTMLElement !== 'undefined' &&
    previousFocus instanceof HTMLElement &&
    previousFocus.isConnected
  ) {
    previousFocus.focus({ preventScroll: true })
  }
})
</script>
<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      tabindex="-1"
      class="player-tags-dialog"
      :aria-label="t('myTags.title')"
      @compositionstart="isComposing = true"
      @compositionend="isComposing = false"
      @keydown.stop="keydown"
      @cancel.prevent="handleDialogCancel"
    >
      <header class="dialog-header">
        {{ t(deleteTarget ? 'myTags.deleteTitle' : 'myTags.title') }}
      </header>
      <div v-if="deleteTarget" class="body delete-details">
        <strong>{{ t('myTags.deleteQuestion', { name: deleteTarget.name }) }}</strong>
        <p>{{ t('myTags.deleteImpact') }}</p>
      </div>
      <template v-else>
        <form @submit.prevent="add">
          <template v-if="creatingGroup">
            <input
              ref="newGroupInput"
              v-model="groupName"
              maxlength="64"
              :placeholder="t('myTags.groupName')"
              :aria-label="t('myTags.groupName')"
            />
            <button class="button button--compact" :disabled="tagBusy || !groupName.trim()">
              {{ t('myTags.createGroup') }}
            </button>
            <button type="button" class="button button--compact" @click="cancelCreatingGroup">
              {{ t('common.cancel') }}
            </button>
          </template>
          <template v-else>
            <div ref="groupSelect" class="group-select" @focusin="bindingTag = ''">
              <BaseSelect
                v-model="group"
                :options="groupOptions"
                :aria-label="t('myTags.group')"
                width="100%"
              />
            </div>
            <button type="button" class="button button--compact" @click="startGroup">
              {{ t('myTags.createGroup') }}
            </button>
            <div class="tag-entry" v-if="moving">
              <span>{{ t('myTags.moveNamed', { name: moving.name }) }}</span>
              <button class="button button--compact" :disabled="tagBusy">
                {{ t('common.confirm') }}
              </button>
              <button type="button" class="button button--compact" @click="cancelMoving">
                {{ t('common.cancel') }}
              </button>
            </div>
            <div class="tag-entry" v-else>
              <input
                ref="newTagInput"
                v-model="name"
                maxlength="64"
                :placeholder="t('myTags.new')"
                :aria-label="t('myTags.new')"
                @focus="bindingTag = ''"
              /><button class="button button--compact" :disabled="tagBusy || !name.trim()">
                {{ t('myTags.add') }}
              </button>
            </div>
          </template>
        </form>
        <div class="body">
          <section v-for="category in categories" :key="category">
            <h3>{{ category || t('myTags.local') }}</h3>
            <div
              v-for="tag in playerTagCatalog.filter((t) => (t.category || '') === category)"
              :key="tag.id"
              class="tag-row"
            >
              <SingleCheckbox
                :id="pinCheckboxId(tag.id)"
                :model-value="tag.pinned"
                :disabled="tagBusy"
                :aria-label="tag.name"
                @change="togglePin(tag)"
              >
                {{ tag.name }}
              </SingleCheckbox>
              <button
                type="button"
                class="button button--compact"
                :class="{ 'button--primary': bindingTag === tag.id }"
                :data-bind-tag="tag.id"
                :aria-pressed="bindingTag === tag.id"
                :aria-label="t('myTags.bindNamed', { name: tag.name })"
                :disabled="tagBusy"
                @blur="stopBinding(tag.id)"
                @click="startBinding(tag.id)"
              >
                {{ tag.key || t('myTags.bind') }}
              </button>
              <button
                type="button"
                class="button button--compact"
                :disabled="tagBusy"
                @click="startMove(tag)"
              >
                {{ t('myTags.moveGroup') }}
              </button>
              <button
                type="button"
                class="button button--compact"
                :data-delete-tag="tag.id"
                :aria-label="t('myTags.deleteNamed', { name: tag.name })"
                :disabled="tagBusy"
                @click="askDelete(tag)"
              >
                {{ t('common.delete') }}
              </button>
              <small v-if="bindingTag === tag.id" class="binding-hint" role="status">
                {{ t('myTags.press') }}
              </small>
            </div>
          </section>
        </div>
        <small>{{ t('myTags.pinHint') }}</small>
      </template>
      <p v-if="tagError" class="error" role="alert">{{ tagError }}</p>
      <footer class="dialog-footer">
        <template v-if="deleteTarget">
          <button
            ref="cancelDeleteButton"
            type="button"
            class="button"
            :disabled="tagBusy"
            @click="cancelDelete"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            type="button"
            class="button button--danger"
            :disabled="tagBusy"
            @click="confirmDelete"
          >
            {{ t('myTags.deleteTitle') }}
          </button>
        </template>
        <button
          v-else
          ref="importButton"
          type="button"
          class="button"
          :disabled="tagBusy"
          @click="handleImport"
        >
          {{ t('myTags.import') }}
        </button>
        <button
          v-if="!deleteTarget"
          type="button"
          class="button"
          :disabled="tagBusy"
          @click="close"
        >
          {{ t('common.close') }}
        </button>
      </footer>
    </dialog>
  </Teleport>
</template>
<style scoped>
.player-tags-dialog {
  width: min(460px, calc(100vw - 16px));
  max-height: min(82vh, 600px);
  box-sizing: border-box;
  margin: auto;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--border-strong, var(--border));
  border-radius: 6px;
  background: var(--bg);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  color: var(--text);
  font-size: 13px;
}
.player-tags-dialog[open] {
  display: flex;
  flex-direction: column;
}
.player-tags-dialog::backdrop {
  background: rgba(0, 0, 0, 0.45);
}
form {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px 18px 6px;
  flex-wrap: wrap;
}
.group-select {
  width: min(180px, 65%);
}
.group-select :deep(.base-select) {
  box-sizing: border-box;
}
.tag-entry {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  overflow-wrap: anywhere;
}
form input {
  flex: 1;
  min-width: 0;
  box-sizing: border-box;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--vscode-input-border, var(--border));
  border-radius: 4px;
  font: inherit;
  background: var(--vscode-input-bg, var(--bg-elev));
  color: var(--text);
}
form input:focus {
  outline: 1px solid var(--accent);
}
.body {
  min-height: 0;
  overflow: auto;
  padding: 10px 18px;
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar) transparent;
}
.body section + section {
  margin-top: 12px;
}
h3 {
  overflow-wrap: anywhere;
  margin: 0 0 4px;
  font-size: 12px;
  color: var(--text-weak);
  font-weight: 500;
}
.tag-row {
  display: grid;
  align-items: center;
  gap: 8px;
  grid-template-columns: minmax(0, 1fr) auto auto auto;
  min-height: 30px;
}
.tag-row :deep(.checkBoxContainer) {
  flex: 1;
  min-width: 0;
}
.delete-details {
  padding-block: 16px;
  overflow-wrap: anywhere;
}
.delete-details p {
  margin-top: 8px;
  color: var(--text-weak);
}
.tag-row :deep(.text) {
  overflow-wrap: anywhere;
}
.binding-hint {
  grid-column: 1 / -1;
  margin-bottom: 6px;
}
@media (max-width: 420px) {
  .tag-row {
    grid-template-columns: auto auto 1fr;
    justify-items: start;
    padding-block: 5px;
    row-gap: 4px;
  }
  .tag-row :deep(.checkBoxContainer) {
    grid-column: 1 / -1;
  }
}
small {
  font-size: 12px;
  color: var(--text-weak);
}
.player-tags-dialog > small,
.error {
  padding: 0 18px 12px;
}

p {
  margin: 0;
}
.error {
  color: var(--danger-text);
  overflow-wrap: anywhere;
}
.player-tags-dialog button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.button--danger {
  color: var(--danger-text);
  background: color-mix(in srgb, var(--danger-text) 14%, var(--bg-elev));
}
.button--danger:hover:enabled {
  color: var(--danger-text);
  background: color-mix(in srgb, var(--danger-text) 24%, var(--bg-elev));
}
</style>
