import client from './client'

export const fetchClips = (page = 1) => client.get(`/videos/clips/?page=${page}`).then(r => r.data)
export const fetchClip = (id) => client.get(`/videos/clips/${id}/`).then(r => r.data)
export const updateClip = (id, data) => client.patch(`/videos/clips/${id}/`, data).then(r => r.data)
export const regenerateClipMetadata = (id) => client.post(`/videos/clips/${id}/regenerate/`).then(r => r.data)
export const deleteClip = (id) => client.delete(`/videos/clips/${id}/`).then(r => r.data)
export const downloadClipUrl = (id) => `${client.defaults.baseURL}/videos/clips/${id}/download/`
export const generateClips = (videoId, options = {}) => client.post(`/videos/${videoId}/clips/generate/`, options).then(r => r.data)
