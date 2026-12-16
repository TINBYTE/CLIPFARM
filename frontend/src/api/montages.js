import client from './client'

/** Page Montage : projets, bibliothèque de médias, rendu. */
export const fetchMontages = () => client.get('/videos/montages/').then((r) => r.data)
export const fetchMontage = (id) => client.get(`/videos/montages/${id}/`).then((r) => r.data)
export const createMontage = (data = {}) => client.post('/videos/montages/', data).then((r) => r.data)
export const updateMontage = (id, data) => client.patch(`/videos/montages/${id}/`, data).then((r) => r.data)
export const deleteMontage = (id) => client.delete(`/videos/montages/${id}/`).then((r) => r.data)
export const renderMontage = (id) => client.post(`/videos/montages/${id}/render/`).then((r) => r.data)
export const stopMontage = (id) => client.delete(`/videos/montages/${id}/render/`).then((r) => r.data)
export const montageDownloadUrl = (id) => `${client.defaults.baseURL}/videos/montages/${id}/download/`

/** kind : videos | clips | stories | uploads */
export const fetchMontageLibrary = (kind) => client.get('/videos/montages/library/', { params: { kind } }).then((r) => r.data)
