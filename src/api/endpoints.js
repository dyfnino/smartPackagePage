// 后端接口清单（smartpkg-bff，前缀 /api/v1）—— 与 src/spv/api/routers/*.py 一一对应
import { api } from './client'

export const endpoints = {
  // ---- 总览 / 监控（monitor.py） ------------------------------------------------------
  overview: () => api.get('/api/v1/overview'),
  tabs: tab => api.get(`/api/v1/tabs/${tab}`),
  agentDetail: a => api.get(`/api/v1/agents/${a}`),
  agentQueue: a => api.get(`/api/v1/agents/${a}/queue`),
  agentFailures: a => api.get(`/api/v1/agents/${a}/failures`),
  accuracy: (agent, day) => api.get('/api/v1/accuracy', { agent, day }),
  kbHealth: () => api.get('/api/v1/kb/health'),
  patrolLatest: () => api.get('/api/v1/patrol/latest'),
  metrics: () => api.get('/api/v1/metrics'),
  streamToken: body => api.post('/api/v1/stream-token', body),

  // ---- 任务（tasks.py） ----------------------------------------------------------------
  tasks: params => api.page('/api/v1/tasks', params),
  task: id => api.get(`/api/v1/tasks/${id}`),
  taskTimeline: id => api.get(`/api/v1/tasks/${id}/timeline`),
  taskSubtasks: (id, agent) => api.get(`/api/v1/tasks/${id}/subtasks/${agent}`),
  taskEvidence: id => api.get(`/api/v1/tasks/${id}/evidence`),
  taskCitations: id => api.get(`/api/v1/tasks/${id}/citations`),
  taskIngest: id => api.get(`/api/v1/tasks/${id}/ingest`),
  getReplay: id => api.get(`/api/v1/tasks/${id}/replay`),
  postReplay: (id, body) => api.post(`/api/v1/tasks/${id}/replay`, body, { idem: true }),
  humanReview: (id, body) => api.post(`/api/v1/tasks/${id}/human-review`, body, { idem: true }),
  runTask: (id, body) => api.post(`/api/v1/tasks/${id}/run`, body, { idem: true }),
  globalSearch: q => api.get('/api/v1/search', { q }),
  declaration: parcel => api.get(`/api/v1/declarations/${parcel}`),   // ① 申报原文（工单弹窗「包裹详情」）

  // ---- 图像接入（ingest.py） ---------------------------------------------------------------
  ingestSubmit: body => api.post('/api/v1/ingest', body, { idem: true }),
  // 演示弹窗「按包裹号」：只传 packageNo，后端按操作文档 §11.5/§11.6 拉申报+X光原图后直调 submit
  ingestDemoPackage: packageNo => api.post('/api/v1/ingest/demo-package', { packageNo }, { idem: true }),

  // ---- 人工复核（review.py） -----------------------------------------------------------
  xrayFindings: params => api.page('/api/v1/xray-findings', params),
  xrayFinding: id => api.get(`/api/v1/xray-findings/${id}`),
  submitReview: (id, body) => api.post(`/api/v1/xray-findings/${id}/review`, body, { idem: true }),
  workOrders: params => api.page('/api/v1/work-orders', params),
  workOrder: parcel => api.get(`/api/v1/work-orders/${parcel}`),
  workOrderDecision: (parcel, body) => api.post(`/api/v1/work-orders/${parcel}/decision`, body, { idem: true }),
  workOrderRevision: (parcel, body) => api.post(`/api/v1/work-orders/${parcel}/revision`, body, { idem: true }),

  // ---- 指令（commands.py） --------------------------------------------------------------
  commandTypes: () => api.get('/api/v1/commands/types'),
  commands: params => api.page('/api/v1/commands', params),
  command: id => api.get(`/api/v1/commands/${id}`),
  submitCommand: body => api.post('/api/v1/commands', body, { idem: true }),
  approveCommand: id => api.post(`/api/v1/commands/${id}/approve`, {}, { idem: true }),
  rejectCommand: id => api.post(`/api/v1/commands/${id}/reject`, {}, { idem: true }),
  rollbackCommand: id => api.post(`/api/v1/commands/${id}/rollback`, {}, { idem: true }),
  dispatchCommand: id => api.post(`/api/v1/commands/${id}/dispatch`, {}, { idem: true }),

  // ---- 知识库（kb.py） --------------------------------------------------------------------
  kbSearch: (q, top_k) => api.get('/api/v1/kb/search', { q, top_k }),
  kbQuery: body => api.post('/api/v1/kb/query', body, { idem: true }),
  kbDraft: body => api.post('/api/v1/kb/draft', body, { idem: true }),
  kbStats: () => api.get('/api/v1/kb/stats'),
  kbReindex: () => api.post('/api/v1/kb/reindex', {}, { idem: true }),

  // ---- 报表 / 查询（query.py） ---------------------------------------------------------------
  stats: params => api.get('/api/v1/stats', params),
  inspections: params => api.page('/api/v1/inspections', params),
  riskLedger: params => api.page('/api/v1/risk-ledger', params),
  workOrders: params => api.page('/api/v1/work-orders', params),
  exportReport: (period, day, fmt) => `/api/v1/reports/${period}/${day}/export?fmt=${fmt}`,
  parcels: params => api.page('/api/v1/parcels', params),
}
