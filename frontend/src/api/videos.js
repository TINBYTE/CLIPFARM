import client from './client'

export const fetchVideos = (page = 1) => client.get(`/videos/?page=${page}`).then((r) => r.data)
export const fetchVideoList = fetchVideos
export const fetchVideo = (id) => client.get(`/videos/${id}/`).then((r) => r.data)
export const fetchVideoStatus = (id) => client.get(`/videos/${id}/status/`).then((r) => r.data)
export const fetchMoments = (id, page = 1) => client.get(`/videos/${id}/moments/?page=${page}`).then((r) => r.data)
export const fetchVideoClips = (id, page = 1) => client.get(`/videos/${id}/clips/?page=${page}`).then((r) => r.data)

export const createVideo = (source_url, isPlaylist = false) =>
  client.post('/videos/', { source_url, is_playlist: isPlaylist }).then((r) => r.data)
export const deleteVideo = (id) => client.delete(`/videos/${id}/delete/`).then((r) => r.data)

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
