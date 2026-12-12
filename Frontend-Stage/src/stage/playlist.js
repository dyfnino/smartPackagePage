import { api } from '../api/client'

async function fetchAutoPlaylist(route) {
  const limit = Math.min(20, Math.max(1, Number(route.query.playlistLimit) || 3))
  const list = await api.get('/api/v1/tasks', { limit, source_tag: 'prod' })
  return (list?.items || []).map(t => t.task_id).filter(Boolean)
}

/**
 * @param {import('vue-router').RouteLocationNormalizedLoaded} route
 * @param {{ defaultAuto?: boolean }} opts  无 URL 时是否用任务列表前 N 条
 * @returns {Promise<string[]>}
 */
export async function resolvePlaylistIds(route, opts = {}) {
  const raw = route.query.playlist
  if (typeof raw !== 'string' || !raw.trim()) {
    return opts.defaultAuto ? fetchAutoPlaylist(route) : []
  }

  if (raw.trim().toLowerCase() === 'auto') {
    return fetchAutoPlaylist(route)
  }

  return raw.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean)
}

export function playlistFromQuery(route) {
  const raw = route.query.playlist
  return typeof raw === 'string' && raw.trim().length > 0
}