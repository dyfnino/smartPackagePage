<template>
  <div class="steps">
    <div class="step" v-for="(s, i) in steps" :key="i">
      <div class="status-dot" :class="{ done: s.status === 'done', running: s.status === 'running', warn: s.status === 'warn', fail: s.status === 'fail' }" style="margin-top: 6px"></div>
      <div>
        <div class="title">{{ s.title }} <span class="tag" v-if="s.tag">{{ s.tag }}</span></div>
        <div class="desc">{{ s.desc }}</div>
      </div>
    </div>
    <div class="empty" v-if="!steps.length">暂无步骤记录</div>
  </div>
</template>
<script setup>
defineProps({ steps: { type: Array, default: () => [] } })
</script>
