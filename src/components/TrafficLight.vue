<template>
  <div class="traffic-light" :title="title">
    <div class="light" :class="{ red: light === 'ERROR', on: true }"></div>
    <div class="light" :class="{ yellow: light === 'WARN' || light === 'STALE' || light === 'DEGRADED', on: true }"></div>
    <div class="light" :class="{ green: light === 'OK', on: true }"></div>
  </div>
</template>
<script setup>
// 后端红绿灯口径（monitor.py / patrol）：OK / WARN / STALE / DEGRADED / ERROR
defineProps({ light: { type: String, default: 'OK' }, title: { type: String, default: '' } })
</script>
