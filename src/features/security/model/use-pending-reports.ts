import { useMutationState } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'
export function usePendingReports(envId: string) {
  return useMutationState({
    filters: { mutationKey: [...qk.securityScans(envId), 'report'], status: 'pending' },
    select: ({ state }) =>
      typeof state.variables === 'string' ? state.variables : (state.variables as { imageRef: string }).imageRef,
  })
}
