export const DOCK_AGENTS = [
  { id: 'A1', label: '申报核对' },
  { id: 'A2', label: '审图' },
  { id: 'A4', label: '综合查验' },
  { id: 'A5', label: '人工工单' },
  { id: 'A6', label: '知识库' },
  { id: 'A7', label: '日报出报' },
]

export const CEO_AGENT = { id: 'CEO', label: '负责编排调度', title: '主Agent 负责编排调度' }

export const ALL_STAGE_AGENTS = [CEO_AGENT, ...DOCK_AGENTS]

export function dockIndex(agentId) {
  const i = DOCK_AGENTS.findIndex(a => a.id === agentId)
  return i >= 0 ? i : -1
}