<template>
  <div class="topbar">
    <div class="brand">智能包裹核验 <small>多 Agent 监控台</small></div>
    <nav class="tabs">
      <RouterLink v-for="t in tabs" :key="t.to" :to="t.to" class="tab-btn" active-class="active">{{ t.label }}</RouterLink>
    </nav>
    <div class="userbox">
      <span class="role-chip">{{ roleLabel }}</span>
      <RouterLink to="/login" class="tab-btn" v-if="showSwitch">切换身份</RouterLink>
    </div>
  </div>
  <RouterView />
</template>
<script setup>
import { computed } from 'vue'
import { getAuth } from './api/client'

// 顶部导航与原页面 tab 结构一致；2026-11-30 全权限模式：默认 supervisor，不做登录
const showSwitch = false
const tabs = [
  { to: '/overview', label: '总览大屏' },
  { to: '/tasks', label: '任务中心' },
  { to: '/review', label: '人工复核' },
  { to: '/commands', label: '指令中心' },
  { to: '/kb', label: '知识库' },
  { to: '/reports', label: '报表中心' },
]
const roleLabel = computed(() => getAuth().token ? 'JWT 已配置' : '全权限 · supervisor')
</script>
