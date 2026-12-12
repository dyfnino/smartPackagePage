import { createRouter, createWebHistory } from 'vue-router'
import WorkflowStageView from '../views/WorkflowStageView.vue'

export default createRouter({
  history: createWebHistory(),
  routes: [{ path: '/', name: 'stage', component: WorkflowStageView }],
})