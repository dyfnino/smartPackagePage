/** @typedef {'running'|'done'|'blocked'} RunStatus */
/** @typedef {'pending'|'active'|'done'} StepStatus */
/** @typedef {'image'|'detection'|'param_diff'|'dialogue'|'none'} PayloadKind */

/**
 * @param {object} p
 * @returns {import('./model.js').WorkflowRun}
 */
export function createWorkflowRun({ runId, taskId, title = '', status = 'running' }) {
  return {
    runId: runId || taskId,
    taskId,
    title: title || `任务 ${taskId}`,
    status,
    steps: [],
    startedAt: null,
    endedAt: null,
    layout: 'focus',
  }
}

/**
 * @param {object} p
 */
export function createWorkflowStep({
  stepId,
  agentId,
  eventType,
  taskId,
  payloadKind = 'none',
  payload = {},
  status = 'pending',
  ts = null,
  cueType = 'stage',
}) {
  return {
    stepId,
    agentId,
    eventType,
    taskId,
    payloadKind,
    payload,
    status,
    ts,
    cueType,
  }
}