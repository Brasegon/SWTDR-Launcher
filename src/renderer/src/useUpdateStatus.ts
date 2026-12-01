import { useEffect, useState } from 'react'
import type { UpdateStatus } from '../../shared/types'
import { launcher } from './api'

/** État des mises à jour du launcher, tenu à jour en direct. */
export function useUpdateStatus(): UpdateStatus | null {
  const [status, setStatus] = useState<UpdateStatus | null>(null)
  useEffect(() => {
    launcher
      .getUpdateStatus()
      .then(setStatus)
      .catch(() => undefined)
    return launcher.onUpdateStatus(setStatus)
  }, [])
  return status
}
