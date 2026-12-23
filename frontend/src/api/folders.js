import client from './client'

/** Dossiers de vidéos (imbricables). */
export const fetchFolders = () => client.get('/videos/folders/').then((r) => r.data)
export const createFolder = ({ path, parent = null }) => client.post('/videos/folders/', { path, parent }).then((r) => r.data)
export const updateFolder = (id, data) => client.patch(`/videos/folders/${id}/`, data).then((r) => r.data)
export const deleteFolder = (id) => client.delete(`/videos/folders/${id}/`).then((r) => r.data)
export const folderClipsZipUrl = (id) => `${client.defaults.baseURL}/videos/folders/${id}/clips.zip`
