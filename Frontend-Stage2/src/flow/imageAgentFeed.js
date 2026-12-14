/**
 * A1 / A2 图像列投喂（与流水线 agent 语义解耦）。
 *
 * - 流水线 timeline 仍按业务 Agent（INGEST→A1、审图 step→A2）建模，见 domain/normalize.js。
 * - 大屏「工作区 panel」由 constants/agents.js 的 panel 决定：
 *   A2 列 = image（接入 X 光原图），A1 列 = detection（原图 + 标注框）。
 * - 本模块统一 push 与双列镜像，避免 taskTracker 内散落副本逻辑。
 */

import { panelKindOf } from '../constants/agents.js'
import { shouldFeedImageAgent } from './mediaGate.js'
import { upsertMediaUnit, engine, nextA1ToFetch } from './displayEngine.js'
import { isReportTaskId } from '../domain/normalize.js'
import { recentTaskIds } from './recentTasks.js'

export function agentIdsInclude(agentIds, id) {
  if (!agentIds) return false
  if (typeof agentIds.has === 'function') return agentIds.has(id)
  return Array.isArray(agentIds) && agentIds.includes(id)
}

function findingCaption(raw, objects) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const top = (objects && objects[0]) || {}
  const category = src.label || src.category || top.label || top.category || ''
  const confidence = src.confidence ?? src.ai_confidence ?? top.confidence
  const mode = src.mode || ''
  if (!category && (confidence == null || confidence === '') && !mode) return null
  return {
    category: String(category || ''),
    confidence: confidence ?? null,
    mode: String(mode || ''),
  }
}

export function pushImageUnit(taskId, agentId, title, extras) {
  if (!shouldFeedImageAgent(taskId, agentId)) return
  const panel = panelKindOf(agentId)
  const objects = panel === 'image' ? [] : (extras.objects || [])
  upsertMediaUnit({
    taskId,
    agentId,
    title: title || taskId,
    kind: panel,
    imageUrl: extras.imageUrl || '',
    displayImageUrl: extras.displayImageUrl || '',
    objects,
    caption: findingCaption(extras.xrayRaw, extras.objects || objects),
  })
}

/** 双列镜像：有图时 A2 原图列去掉 objects；有检测框时回填 A1 标注列 */
export function mirrorImagePanels(taskId, title, pack, sourceAgentId, objects) {
  const img = pack.imageUrl || pack.displayImageUrl
  const objs = objects || pack.objects || []
  if (sourceAgentId === 'A1' && img) {
    pushImageUnit(taskId, 'A2', title, { ...pack, objects: [] })
  }
  if (sourceAgentId === 'A2' && img) {
    pushImageUnit(taskId, 'A1', title, { ...pack, objects: objs })
  }
}

/** media 补齐后同时刷新两列 */
export function pushPanelsFromMedia(taskId, title, mediaExtras) {
  const t = title || mediaExtras.title || taskId
  pushImageUnit(taskId, 'A1', t, { ...mediaExtras, objects: mediaExtras.objects || [] })
  pushImageUnit(taskId, 'A2', t, { ...mediaExtras, objects: [] })
}

/**
 * @returns {boolean} true 表示已异步 ensureMedia，调用方应 continue 跳过后续 push
 */
export function feedImageAgentStep(taskId, title, extras, step, deps) {
  const { ensureMedia, tasks, extrasFromMedia } = deps
  const agentId = step.agentId
  const objs = step.payloadKind === 'detection' && step.payload?.objects?.length
    ? step.payload.objects
    : (extras.objects || [])
  const pack = { ...extras, objects: objs }

  if (agentId === 'A1' && !objs.length) {
    pushImageUnit(taskId, 'A1', title, pack)
    mirrorImagePanels(taskId, title, pack, 'A1', objs)
    void ensureMedia(taskId).then(media => {
      if (!media) return
      const m = extrasFromMedia(taskId, tasks.get(taskId), media)
      pushPanelsFromMedia(taskId, media.title || title, { ...m, objects: media.objects || [] })
    })
    return true
  }

  pushImageUnit(taskId, agentId, title, pack)
  mirrorImagePanels(taskId, title, pack, agentId, objs)
  return false
}

export function createImageQueueHelpers({ tasks, ensureMedia, extrasFromMedia, partialExtras }) {
  function tryPushDetectionWhenReady(taskId) {
    const t = tasks.get(taskId)
    if (!t || isReportTaskId(taskId)) return
    void ensureMedia(taskId).then(media => {
      if (!media) return
      const extras = extrasFromMedia(taskId, tasks.get(taskId), media)
      pushPanelsFromMedia(taskId, extras.title, { ...extras, objects: media.objects || [] })
    })
  }

  function primeQueueDisplay(taskId, agentIds) {
    const t = tasks.get(taskId)
    if (!t) return
    const partial = { ...partialExtras(taskId, t), objects: [] }
    if (agentIdsInclude(agentIds, 'A1') || !agentIds) {
      pushImageUnit(taskId, 'A1', partial.title, partial)
    }
    if (agentIdsInclude(agentIds, 'A2') || !agentIds) {
      pushImageUnit(taskId, 'A2', partial.title, partial)
      if (!partial.imageUrl) void ensureMedia(taskId)
    }
    if ((agentIdsInclude(agentIds, 'A1') || !agentIds) && partial.imageUrl) {
      tryPushDetectionWhenReady(taskId)
    }
  }

  function pollDetectionPanelMedia() {
    const ch = engine.channels.A1
    if (!ch || ch.kind !== 'detection') return
    const newest = recentTaskIds()[0]
    if (newest) tryPushDetectionWhenReady(newest)
    const id = nextA1ToFetch()
    if (id && id !== newest) tryPushDetectionWhenReady(id)
  }

  return { tryPushDetectionWhenReady, primeQueueDisplay, pollDetectionPanelMedia }
}