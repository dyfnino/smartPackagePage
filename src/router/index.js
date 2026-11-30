import { createRouter, createWebHistory } from 'vue-router'

// 与后端 bff（smartpkg-bff :8080）能力一一对应：
//   总览大屏      → GET /api/v1/overview / /tabs/{tab} / /agents/{agent}
//   Agent 详情    → GET /api/v1/agents/{agent} + /queue + /failures + /accuracy
//   任务中心      → GET /api/v1/tasks（游标分页）→ /tasks/{id} 详情
//   任务详情      → timeline / subtasks / evidence / human-review / replay
//   人工复核      → /xray-findings + review + /work-orders/{parcel}/decision
//   指令中心      → /commands（types/submit/approve/reject/rollback/dispatch）
//   知识库        → /kb/search /kb/stats /kb/draft
//   报表          → /stats /accuracy /reports/{period}/{day}/export
const routes = [
  { path: '/', redirect: '/overview' },
  { path: '/overview', name: 'overview', component: () => import('../views/OverviewView.vue'), meta: { title: '总览大屏' } },
  { path: '/agents/:agent', name: 'agent', component: () => import('../views/AgentDetailView.vue'), meta: { title: 'Agent 详情' } },
  { path: '/tasks', name: 'tasks', component: () => import('../views/TasksView.vue'), meta: { title: '任务中心' } },
  { path: '/tasks/:taskId', name: 'task-detail', component: () => import('../views/TaskDetailView.vue'), meta: { title: '任务详情' } },
  { path: '/review', name: 'review', component: () => import('../views/ReviewView.vue'), meta: { title: '人工复核' } },
  { path: '/commands', name: 'commands', component: () => import('../views/CommandsView.vue'), meta: { title: '指令中心' } },
  { path: '/kb', name: 'kb', component: () => import('../views/KnowledgeView.vue'), meta: { title: '知识库' } },
  { path: '/reports', name: 'reports', component: () => import('../views/ReportsView.vue'), meta: { title: '报表中心' } },
  { path: '/login', name: 'login', component: () => import('../views/LoginView.vue'), meta: { title: '登录' } },
]

const router = createRouter({ history: createWebHistory(), routes })

// 2026-11-30：取消登录守卫与权限验证（用户要求全权限模式，client.js 默认 X-Dev-Role=supervisor）
router.afterEach(to => { document.title = `${to.meta.title || ''} · 智能包裹核验监控台` })
export default router
