import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { containersOptions } from '@/features/containers/api/use-containers'
import { imagesOptions } from '@/features/images/api/use-images'
import { networksOptions } from '@/features/networks/api/use-networks'
import { volumesOptions } from '@/features/volumes/api/use-volumes'
import { qk } from '@/shared/api/query-keys'
import { parseEnvironmentPath } from '@/shared/lib/app-router'

// Wait for intent so moving the pointer across the sidebar doesn't query every remote list.
export function useResourcePrefetch(location: string) {
  const client = useQueryClient()
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const cancel = () => clearTimeout(timer.current)
  useEffect(() => cancel, [location])

  return (path: string) => {
    if (path === location) return
    const route = parseEnvironmentPath(path)
    if (!route) return
    const { envId, section } = route
    function schedule() {
      cancel()
      timer.current = setTimeout(() => {
        if (client.getQueryState(qk.dockerAccess(envId))?.status !== 'success') return
        switch (section) {
          case 'images':
            return void client.prefetchQuery(imagesOptions(envId))
          case 'networks':
            return void client.prefetchQuery(networksOptions(envId))
          case 'volumes':
            return void client.prefetchQuery(volumesOptions(envId))
          case 'containers':
            return void client.prefetchQuery(containersOptions(envId))
        }
      }, 100)
    }
    return { onPointerEnter: schedule, onPointerLeave: cancel, onFocus: schedule, onBlur: cancel }
  }
}
