import axios from 'axios'

const baseURL = process.env.NODE_ENV === 'development' 
  ? 'http://localhost:8000/api'
  : '/api'

const client = axios.create({
  baseURL: baseURL,
  headers: {
    'X-Requested-With': 'XMLHttpRequest',
  }
})

// Add CSRF token to POST/PATCH/DELETE requests
client.interceptors.request.use((config) => {
  if (['post', 'patch', 'put', 'delete'].includes(config.method?.toLowerCase())) {
    // Try to get CSRF token from cookie
    const csrftoken = document.cookie
      .split('; ')
      .find(row => row.startsWith('csrftoken='))
      ?.split('=')[1]
    
    if (csrftoken) {
      config.headers['X-CSRFToken'] = csrftoken
    }
  }
  
  return config
})

export default client
