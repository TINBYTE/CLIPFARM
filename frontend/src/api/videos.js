
import client from './client'

export const fetchVideos = (page = 1) => client.get(`/videos/?page=${page}`).then(r => r.data)

export const createVideo = (source_url, isPlaylist = false) => {
	return client.post('/videos/', { source_url, is_playlist: isPlaylist }).then(r => r.data)
}

export const getDownloadProgress = (videoId) => {
	return client.get(`/videos/${videoId}/progress/`).then(r => r.data)
}

export const cancelDownload = (videoId) => {
	return client.post(`/videos/${videoId}/cancel/`).then(r => r.data)
}
export const cancelVideoProcess = (videoId) => cancelDownload(videoId)

export const triggerPipeline = (id, options = {}) => client.post(`/videos/${id}/pipeline/`, { options }).then(r => r.data)
export const runVideoStep = (id, step, options = {}) => client.post(`/videos/${id}/steps/${step}/`, { options }).then(r => r.data)
export const deleteVideo = (id) => client.delete(`/videos/${id}/delete/`).then(r => r.data)

export const fetchVideoStatus = (id) => client.get(`/videos/${id}/status/`).then(r => r.data)

export const fetchMoments = (id, page = 1) => client.get(`/videos/${id}/moments/?page=${page}`).then(r => r.data)

export const fetchVideoClips = (id, page = 1) => client.get(`/videos/${id}/clips/?page=${page}`).then(r => r.data)

export const fetchVideoList = (page = 1) => fetchVideos(page)

export const fetchVideo = (id) => client.get(`/videos/${id}/`).then(r => r.data)
