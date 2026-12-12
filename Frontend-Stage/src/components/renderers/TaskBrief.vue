<template>
  <div style="font-size:13px;line-height:1.6">
    <p><b>{{ payload.title }}</b></p>
    <p v-if="payload.summary" class="muted">{{ payload.summary }}</p>
  </div>
</template>
<script setup>
defineProps({ payload: { type: Object, default: () => ({}) } })
</script>