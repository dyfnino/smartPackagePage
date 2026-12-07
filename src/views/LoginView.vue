<template>
  <div class="view" style="max-width: 520px">
    <div class="card">
      <h3>选择身份进入监控台</h3>
      <p class="muted" style="margin-bottom:14px">
        后端 auth.enabled=false（联调）时用 <code>X-Dev-Role</code> 头扮演角色；
        生产开启 JWT 后在此粘贴 Bearer Token（Authorization 头）。
      </p>
      <div style="display:grid; gap:10px; margin-bottom:14px">
        <label class="muted" style="font-size:12px">联调角色（X-Dev-Role）</label>
        <select v-model="devRole">
          <option value="operator">查验操作员</option>
          <option value="supervisor">查验主管</option>
          <option value="customs">关务专家</option>
          <option value="ops">运维</option>
          <option value="management">管理层（仅 KPI）</option>
        </select>
        <label class="muted" style="font-size:12px">场站（可选）</label>
        <input v-model="station" placeholder="如：PVG-01" />
        <label class="muted" style="font-size:12px">生产 JWT Token（可选，填写后优先于 dev 角色）</label>
        <textarea v-model="token" rows="2" placeholder="eyJhbGciOi..."></textarea>
      </div>
      <button class="btn primary" style="width:100%" @click="enter">进入监控台</button>
    </div>
  </div>
</template>
<script setup>
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { setAuth } from '../api/client'

const router = useRouter()
const devRole = ref('operator'), station = ref(''), token = ref('')
function enter() {
  setAuth({ devRole: token.value ? '' : devRole.value, station: station.value || '', token: token.value.trim() })
  router.push('/overview')
}
</script>
