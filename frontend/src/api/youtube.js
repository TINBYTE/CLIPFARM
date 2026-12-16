import client from './client'

/** Déploiement des clips sur YouTube (Shorts). */
export const fetchYouTubeStatus = () => client.get('/videos/youtube/status/').then((r) => r.data)
export const disconnectYouTube = () => client.post('/videos/youtube/disconnect/').then((r) => r.data)
/** URL à ouvrir dans le navigateur pour connecter la chaîne ; next = page où revenir. */
export const youtubeConnectUrl = (next) => `${client.defaults.baseURL}/videos/youtube/connect/?next=${encodeURIComponent(next)}`
export const fetchYouTubePreview = (ids) => client.get('/videos/youtube/preview/', { params: { ids: ids.join(',') } }).then((r) => r.data)
export const deployToYouTube = (payload) => client.post('/videos/youtube/deploy/', payload).then((r) => r.data)
export const fetchYouTubeUploads = (batch) => client.get('/videos/youtube/uploads/', { params: { batch } }).then((r) => r.data)
export const cancelYouTubeBatch = (batch) => client.post('/videos/youtube/uploads/', { batch }).then((r) => r.data)
