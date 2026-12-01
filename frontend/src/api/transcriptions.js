import client from './client'

/** Page « Transcrire » : fichiers audio ou vidéo -> texte. */
export const fetchTranscriptionOptions = () => client.get('/videos/transcriptions/options/').then((r) => r.data)
export const fetchTranscriptions = () => client.get('/videos/transcriptions/').then((r) => r.data)
export const fetchTranscription = (id) => client.get(`/videos/transcriptions/${id}/`).then((r) => r.data)

export const uploadTranscription = (file, options, onProgress) => {
  const form = new FormData()
  form.append('file', file)
  Object.entries(options).forEach(([key, value]) => value != null && form.append(key, value))
  return client
    .post('/videos/transcriptions/', form, {
      onUploadProgress: (e) => onProgress?.(e.total ? Math.round((100 * e.loaded) / e.total) : 0),
    })
    .then((r) => r.data)
}

export const updateTranscription = (id, data) => client.patch(`/videos/transcriptions/${id}/`, data).then((r) => r.data)
export const deleteTranscription = (id) => client.delete(`/videos/transcriptions/${id}/`).then((r) => r.data)
export const cancelTranscription = (id) => client.post(`/videos/transcriptions/${id}/cancel/`).then((r) => r.data)
export const retryTranscription = (id, options) => client.post(`/videos/transcriptions/${id}/retry/`, options).then((r) => r.data)
