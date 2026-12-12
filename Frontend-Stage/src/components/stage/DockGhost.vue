<template>
  <div class="dock-ghost" ref="root"></div>
</template>
<script setup>
import { ref } from 'vue'
const root = ref(null)
defineExpose({ el: root })
</script>