import axios from 'axios'

/*
 * Toujours en relatif : en développement, Vite relaie /api et /media vers
 * Django (vite.config.js) ; en production, Django sert les deux. Plus de
 * problème CORS selon qu'on ouvre localhost ou 127.0.0.1.
 */
const client = axios.create({
  baseURL: '/api',
  headers: { 'X-Requested-With': 'XMLHttpRequest' },
})

client.interceptors.request.use((config) => {
  if (['post', 'patch', 'put', 'delete'].includes(config.method?.toLowerCase())) {
    const csrftoken = document.cookie
      .split('; ')
      .find((row) => row.startsWith('csrftoken='))
      ?.split('=')[1]
    if (csrftoken) config.headers['X-CSRFToken'] = csrftoken
  }
  return config
})

export default client
