import { isReportTaskId } from '../domain/normalize.js'
import { panelKindOf } from '../constants/agents.js'

/** RPT 日报任务不应占用 A1/A2 图像通道 */
export function shouldFeedImageAgent(taskId, agentId) {
  if (agentId !== 'A1' && agentId !== 'A2') return false
  if (isReportTaskId(taskId)) return false
  return true
}

function hasImageUrl(unit) {
  const url = String(unit?.displayImageUrl || unit?.imageUrl || '').trim()
  return !!url && url !== '***'
}

/** 带标注列（A1）：须图像 + 至少一个检测框后才上台（停留计时从标注就绪起算） */
export function isDetectionPanelReadyForStage(unit) {
  if (!unit || panelKindOf(unit.agentId) !== 'detection') return false
  return hasImageUrl(unit) && (unit.objects?.length || 0) > 0
}

export function hasDetectionAnnotations(unit) {
  return (unit?.objects?.length || 0) > 0
}

export function isImageUnitPresentable(unit) {
  if (!unit) return false
  const panel = panelKindOf(unit.agentId)
  if (panel === 'detection' || unit.kind === 'detection') {
    return isDetectionPanelReadyForStage(unit)
  }
  return hasImageUrl(unit)
}

export function isMediaPayloadPresentable(agentId, { imageUrl, displayImageUrl, objects } = {}) {
  const kind = panelKindOf(agentId)
  if (kind !== 'image' && kind !== 'detection') return false
  return isImageUnitPresentable({
    agentId,
    kind,
    imageUrl,
    displayImageUrl,
    objects: objects || [],
  })
}

export function isTaskNotFoundError(e) {
  const msg = String(e?.message || e?.code || '')
  const code = String(e?.code || '').toUpperCase()
  return /不存在|not\s*found/i.test(msg)
    || code === 'NOT_FOUND'
    || /HTTP\s*404/i.test(msg)
}