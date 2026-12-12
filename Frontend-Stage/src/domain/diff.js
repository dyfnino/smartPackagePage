/**
 * @param {import('./model.js').WorkflowRun} prevRun
 * @param {import('./model.js').WorkflowRun} nextRun
 * @param {Set<string>} playedStepIds
 */
export function diffRuns(prevRun, nextRun, playedStepIds) {
  const prevIds = new Set((prevRun?.steps || []).map(s => s.stepId))
  const added = []
  for (const step of nextRun?.steps || []) {
    if (playedStepIds.has(step.stepId)) continue
    if (!prevIds.has(step.stepId)) added.push(step)
  }
  added.sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || '')))
  return added
}

const KIND_RANK = { detection: 5, image: 4, dialogue: 3, param_diff: 2, none: 1 }

/** 连续同一 Agent 的步骤合成一次上台，避免审图等多步推理把舞台钉死 */
export function collapseAgentVisits(steps) {
  const out = []
  for (const step of steps || []) {
    if (step.cueType === 'finalize') continue
    const prev = out[out.length - 1]
    if (prev && prev.agentId === step.agentId && step.cueType !== 'dispatch' && prev.cueType !== 'dispatch') {
      prev.stepIds.push(step.stepId)
      const nextRank = KIND_RANK[step.payloadKind] || 0
      const prevRank = KIND_RANK[prev.payloadKind] || 0
      if (nextRank >= prevRank) {
        prev.payloadKind = step.payloadKind
        prev.payload = step.payload
        prev.cueType = step.cueType || prev.cueType
      }
      continue
    }
    out.push({
      ...step,
      stepIds: [step.stepId],
    })
  }
  return out
}

export function visitsToCues(visits) {
  let lastStage = null
  return visits.map(step => {
    let type = step.cueType || 'stage'
    if ((type === 'stage' || type === 'handoff') && lastStage && lastStage !== step.agentId) type = 'handoff'
    if (type === 'stage' || type === 'handoff') lastStage = step.agentId
    return {
      type,
      agentId: step.agentId,
      payloadKind: step.payloadKind,
      payload: step.payload,
      stepId: step.stepId,
      stepIds: step.stepIds || [step.stepId],
    }
  })
}

export function stepsToCues(steps) {
  return steps.map(step => ({
    type: step.cueType || 'stage',
    agentId: step.agentId,
    payloadKind: step.payloadKind,
    payload: step.payload,
    stepId: step.stepId,
  }))
}