import client from './client'

/** Comptes Instagram synchronisés (téléchargement des nouvelles vidéos de chaque profil). */
export const fetchSources = () => client.get('/videos/sources/').then((r) => r.data)
export const createSource = ({ url, folder = null, max_videos = null, sync = true }) => client.post('/videos/sources/', { url, folder, max_videos, sync }).then((r) => r.data)
export const updateSource = (id, data) => client.patch(`/videos/sources/${id}/`, data).then((r) => r.data)
export const deleteSource = (id) => client.delete(`/videos/sources/${id}/`).then((r) => r.data)
/** redownload : reprend aussi les vidéos téléchargées puis supprimées. */
export const syncSource = (id, { redownload = false } = {}) => client.post(`/videos/sources/${id}/sync/`, redownload ? { redownload } : {}).then((r) => r.data)
export const fetchInstagramCookies = () => client.get('/videos/sources/cookies/').then((r) => r.data)
export const uploadInstagramCookies = (file) => {
  const form = new FormData()
  form.append('file', file)
  return client.post('/videos/sources/cookies/', form).then((r) => r.data)
}
/** Actions groupées sur les comptes : 'sync' (l'un après l'autre), 'stop' ou 'delete'. */
export const sourceBulkAction = (action, ids) => client.post('/videos/sources/bulk/', { action, ids }).then((r) => r.data)
