<template>
  <div class="traffic-light" :title="title">
    <div class="light" :class="{ red: light === 'ERROR', on: true }"></div>
    <div class="light" :class="{ yellow: yellowStates.includes(light), on: true }"></div>
    <div class="light" :class="{ green: light === 'OK', on: true }"></div>
  </div>
</template>
<script setup>
// 后端红绿灯口径（monitor.py / patrol）：STALE > ERROR > RETRY/WAIT > BUSY > OK
// 红=ERROR；黄=WARN/STALE/DEGRADED/RETRY/WAIT/BUSY；绿=OK
defineProps({
  light: { type: String, default: 'OK' },
  title: { type: String, default: '' },
  yellowStates: { type: Array, default: () => ['WARN', 'STALE', 'DEGRADED', 'RETRY/WAIT', 'BUSY'] },
})
</script>
