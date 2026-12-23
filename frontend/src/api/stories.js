import client from './client'

/** Stories Instagram : téléchargées dans media/stories/<date du jour>/<compte>/. */
export const fetchStoryJobs = () => client.get('/videos/sources/stories/').then((r) => r.data)
/** Stories choisies -> un clip chacune : { clips: [ids], skipped: [{ path, error }] }. */
export const storiesToClips = (paths) => client.post('/videos/sources/stories/clips/', { paths }).then((r) => r.data)
/** Supprime des stories du disque : { deleted: [chemins], skipped: [{ path, error }] }. */
export const deleteStories = (paths) => client.post('/videos/sources/stories/delete/', { paths }).then((r) => r.data)
export const downloadStories = ({ url = null, ids = [] }) => client.post('/videos/sources/stories/', { url, ids }).then((r) => r.data)
