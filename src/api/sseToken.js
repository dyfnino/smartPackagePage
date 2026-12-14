import { api } from './client'

export async function fetchStreamToken() {
  const data = await api.post('/api/v1/stream-token', {})
  return data.token
}