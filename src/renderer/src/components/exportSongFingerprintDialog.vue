<script setup lang="ts">
import FingerprintFileOperationDialog from './FingerprintFileOperationDialog.vue'

const emit = defineEmits<{ cancel: [] }>()
</script>

<template>
  <FingerprintFileOperationDialog operation="export" @cancel="emit('cancel')" />
</template>
