import { QueryClient } from '@tanstack/react-query'
import { trackMetricReadings } from '@/shared/api/recent-metrics'

export function createQueryClient() {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 5_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: false,
        retry: 1,
      },
      mutations: {
        retry: 0,
      },
    },
  })
  trackMetricReadings(client)
  return client
}
