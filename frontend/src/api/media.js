/** Base des URLs /media (le backend sert les fichiers sur le même hôte que l'API). */
export const mediaBase = ''
export const mediaUrl = (path) => (path ? `${mediaBase}${path}` : null)
