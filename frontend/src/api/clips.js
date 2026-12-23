import client from './client'

export const fetchClip = (id) => client.get(`/videos/clips/${id}/`).then((r) => r.data)
export const updateClip = (id, data) => client.patch(`/videos/clips/${id}/`, data).then((r) => r.data)
export const deleteClip = (id) => client.delete(`/videos/clips/${id}/`).then((r) => r.data)
export const regenerateClipMetadata = (id) => client.post(`/videos/clips/${id}/regenerate/`).then((r) => r.data)
export const downloadClipUrl = (id) => `${client.defaults.baseURL}/videos/clips/${id}/download/`
export const fetchClipScript = (id) => client.get(`/videos/clips/${id}/script/`).then((r) => r.data)
export const clipScriptUrl = (id) => `${client.defaults.baseURL}/videos/clips/${id}/script.txt`
export const videoScriptsUrl = (videoId) => `${client.defaults.baseURL}/videos/${videoId}/scripts.zip`

export const fetchClipEdit = (id) => client.get(`/videos/clips/${id}/edit/`).then((r) => r.data)
export const updateClipEdit = (id, data) => client.patch(`/videos/clips/${id}/edit/`, data).then((r) => r.data)

/** Applique des réglages d'habillage et relance le rendu (sur place, sans dupliquer).
 * videoId null : lot de clips de plusieurs vidéos (clipIds obligatoires). */
export const applyClipEdits = (videoId, { clipIds = null, settings }) =>
  client
    .patch(videoId ? `/videos/${videoId}/clips/batch-edit/` : '/videos/clips/batch-edit/', clipIds ? { clip_ids: clipIds, settings } : { all: true, settings })
    .then((r) => r.data)

/** Arrête tous les rendus de clips en cours ou en attente. Renvoie { stopped }. */
export const stopAllRenders = () => client.post('/videos/clips/render/stop/').then((r) => r.data)

/** Lot de clips enregistré côté serveur : l'éditeur s'ouvre avec un lien court (/editor/<id>). */
export const createClipLot = ({ ids, name = '', back = '' }) => client.post('/videos/clips/lots/', { ids, name, back }).then((r) => r.data)
export const fetchClipLot = (lotId) => client.get(`/videos/clips/lots/${lotId}/`).then((r) => r.data)

/** Vidéos choisies (ou tout un dossier) -> un clip « vidéo entière » chacune, sans découpe. */
export const createWholeClips = ({ videoIds = [], folder = null }) =>
  client.post('/videos/clips/whole/', folder && !videoIds.length ? { folder } : { video_ids: videoIds }).then((r) => r.data)

/** Bibliothèque de l'éditeur : kind = 'music' | 'images'. */
export const fetchAssets = (kind) => client.get('/videos/assets/', { params: { kind } }).then((r) => r.data)
export const uploadAsset = (kind, file) => {
  const form = new FormData()
  form.append('kind', kind)
  form.append('file', file)
  return client.post('/videos/assets/', form).then((r) => r.data)
}

/** « Voix seule » (musique retirée) : { status: idle|processing|ready|error|unavailable, url?, error? }. */
export const fetchClipVocals = (id) => client.get(`/videos/clips/${id}/vocals/`).then((r) => r.data)
export const startClipVocals = (id) => client.post(`/videos/clips/${id}/vocals/`).then((r) => r.data)
/** Tout un lot, action = 'start' | 'stop' | 'status' : { total, ready, pending, errors, unavailable, error }. */
export const clipVocalsBulk = (action, ids) => client.post('/videos/clips/vocals/', { action, ids }).then((r) => r.data)

/** Raccourcir / allonger un clip : bornes en secondes dans la vidéo source. */
export const updateClipWindow = (id, start, end) => client.patch(`/videos/clips/${id}/window/`, { start, end }).then((r) => r.data)

/** Un clip = la vidéo entière (vidéos déjà verticales : on passe directement à l'habillage). */
export const createWholeClip = (videoId) => client.post(`/videos/${videoId}/clips/whole/`).then((r) => r.data)

/** Actions groupées : action = 'delete' | 'delete_source' (vidéo d'origine comprise) | 'deploy' | 'undeploy' | 'regenerate'. */
export const clipBulkAction = (action, ids) => client.post('/videos/clips/bulk/', { action, ids }).then((r) => r.data)
export const clipsZipUrl = (ids) => `${client.defaults.baseURL}/videos/clips/zip/?ids=${ids.join(',')}`
