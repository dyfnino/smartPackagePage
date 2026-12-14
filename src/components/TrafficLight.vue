<template>
  <div class="traffic-light" :title="title">
    <div class="light" :class="{ red: light === 'ERROR', on: true }"></div>
    <div class="light" :class="{ yellow: yellowStates.includes(light), on: true }"></div>
    <div class="light" :class="{ green: light === 'OK', on: true }"></div>
  </div>
</template>
<script setup>
defineProps({
  light: { type: String, default: 'OK' },
  title: { type: String, default: '' },
  yellowStates: { type: Array, default: () => ['WARN', 'STALE', 'DEGRADED', 'RETRY/WAIT', 'BUSY'] },
})
</script>