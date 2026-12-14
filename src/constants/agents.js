/**
 * panel：工作区 UI 类型（image / detection / log），可与 timeline 里的流水线 agent 不同。
 * 例如审图业务 step 仍归 A2，但大屏上原图在 A2 列、带框图在 A1 列。
 */
export const DOCK_AGENTS = [
  { id: 'A1', label: '申报核对', panel: 'detection' },
  { id: 'A2', label: '审图', panel: 'image' },
  { id: 'A3', label: '商品库', panel: 'log' },
  { id: 'A4', label: '综合查验', panel: 'log' },
  { id: 'A5', label: '人工工单', panel: 'log' },
  { id: 'A6', label: '知识库', panel: 'log' },
  { id: 'A7', label: '日报出报', panel: 'log' },
]

export const CEO_AGENT = { id: 'CEO', label: '负责编排调度', title: '主Agent 负责编排调度' }

export const ALL_STAGE_AGENTS = [CEO_AGENT, ...DOCK_AGENTS]

export function dockIndex(agentId) {
  const i = DOCK_AGENTS.findIndex(a => a.id === agentId)
  return i >= 0 ? i : -1
}

/** 图像类展示区（A2 接入原图 / A1 原图+标注框）；其余为日志滚动展示区 */
export function panelKindOf(agentId) {
  return DOCK_AGENTS.find(a => a.id === agentId)?.panel || 'log'
}
