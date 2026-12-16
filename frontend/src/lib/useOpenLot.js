import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { createClipLot } from '../api/clips'

/** Ouvre des clips dans l'éditeur en lot (lien court /editor/<lot>), avec retour à la page actuelle. */
export function useOpenLot() {
  const navigate = useNavigate()
  const location = useLocation()
  const back = location.pathname + location.search
  return useCallback(
    async (ids, name = '') => {
      const lot = await createClipLot({ ids, name, back })
      navigate(`/editor/${lot.id}`)
      return lot
    },
    [navigate, back]
  )
}
