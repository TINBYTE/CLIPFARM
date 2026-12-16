import client from './client'

/** Liste paginée. folder : id d'un dossier, 'root' (hors dossier) ou rien (toutes) ; q : recherche dans tous les dossiers. */
export const fetchVideos = (page = 1, { folder, q } = {}) =>
  client.get('/videos/', { params: { page, folder: folder || undefined, q: q || undefined } }).then((r) => r.data)
export const fetchVideoList = fetchVideos
export const fetchVideo = (id) => client.get(`/videos/${id}/`).then((r) => r.data)
export const fetchVideoStatus = (id) => client.get(`/videos/${id}/status/`).then((r) => r.data)
export const fetchMoments = (id, page = 1) => client.get(`/videos/${id}/moments/?page=${page}`).then((r) => r.data)
export const fetchVideoClips = (id, page = 1) => client.get(`/videos/${id}/clips/?page=${page}`).then((r) => r.data)

/** force : télécharger même si le lien est dans l'historique (sinon 409 already_downloaded). */
export const createVideo = (source_url, isPlaylist = false, folder = null, force = false) =>
  client
    .post('/videos/', { source_url, is_playlist: isPlaylist, ...(folder ? { folder } : {}), ...(force ? { force: true } : {}) })
    .then((r) => r.data)

/** Dossiers de vidéos (imbricables). */
export const fetchFolders = () => client.get('/videos/folders/').then((r) => r.data)
export const createFolder = ({ path, parent = null }) => client.post('/videos/folders/', { path, parent }).then((r) => r.data)
export const updateFolder = (id, data) => client.patch(`/videos/folders/${id}/`, data).then((r) => r.data)
export const deleteFolder = (id) => client.delete(`/videos/folders/${id}/`).then((r) => r.data)
export const moveVideoToFolder = (videoId, folder) => client.patch(`/videos/${videoId}/`, { folder: folder || null }).then((r) => r.data)
export const folderClipsZipUrl = (id) => `${client.defaults.baseURL}/videos/folders/${id}/clips.zip`
export const deleteVideo = (id) => client.delete(`/videos/${id}/delete/`).then((r) => r.data)

export const updateCaptionsOffset = (id, captionsOffset) =>
  client.patch(`/videos/${id}/captions-offset/`, { captions_offset: captionsOffset }).then((r) => r.data)

export const runVideoStep = (id, step, options = {}) => client.post(`/videos/${id}/steps/${step}/`, { options }).then((r) => r.data)
export const cancelVideoProcess = (id) => client.post(`/videos/${id}/cancel/`).then((r) => r.data)

export const importTranscript = (id, { file = null, content = null, language = '' } = {}) => {
  if (file) {
    const form = new FormData()
    form.append('file', file)
    if (language) form.append('language', language)
    return client.post(`/videos/${id}/transcript/import/`, form).then((r) => r.data)
  }
  return client.post(`/videos/${id}/transcript/import/`, { content, language }).then((r) => r.data)
}

export const transcriptionAudioUrl = (id) => `${client.defaults.baseURL}/videos/${id}/transcript/audio/`

/** Base des URLs /media (le backend sert les fichiers sur le même hôte que l'API). */
export const mediaBase = ''
export const mediaUrl = (path) => (path ? `${mediaBase}${path}` : null)

/** Moments choisis pour la découpe (les autres sont décochés). */
export const saveMomentSelection = (id, momentIds) =>
  client.post(`/videos/${id}/moments/selection/`, { moment_ids: momentIds }).then((r) => r.data)

/** Moments manuels : création (cochée d'office), modification des bornes, suppression. */
export const createMoment = (id, { start_time, end_time }) =>
  client.post(`/videos/${id}/moments/`, { start_time, end_time }).then((r) => r.data)
export const updateMoment = (momentId, data) => client.patch(`/videos/moments/${momentId}/`, data).then((r) => r.data)
export const deleteMoment = (momentId) => client.delete(`/videos/moments/${momentId}/`).then((r) => r.data)

/** Transcription détaillée : origine, fichiers (chemins relatifs), pistes YouTube, segments. */
export const fetchTranscript = (id) => client.get(`/videos/${id}/transcript/`).then((r) => r.data)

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

/** Stories Instagram : téléchargées dans media/stories/<date du jour>/<compte>/. */
export const fetchStoryJobs = () => client.get('/videos/sources/stories/').then((r) => r.data)
export const downloadStories = ({ url = null, ids = [] }) => client.post('/videos/sources/stories/', { url, ids }).then((r) => r.data)

/** Actions groupées sur les vidéos : 'delete' ou 'move' (folder = id ou null). */
export const videoBulkAction = (action, ids, extra = {}) => client.post('/videos/bulk/', { action, ids, ...extra }).then((r) => r.data)
/** Actions groupées sur les comptes : 'sync' (l'un après l'autre), 'stop' ou 'delete'. */
export const sourceBulkAction = (action, ids) => client.post('/videos/sources/bulk/', { action, ids }).then((r) => r.data)
