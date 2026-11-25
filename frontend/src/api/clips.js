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

/** Applique des réglages d'habillage et relance le rendu (sur place, sans dupliquer). */
export const applyClipEdits = (videoId, { clipIds = null, settings }) =>
  client
    .patch(`/videos/${videoId}/clips/batch-edit/`, clipIds ? { clip_ids: clipIds, settings } : { all: true, settings })
    .then((r) => r.data)
