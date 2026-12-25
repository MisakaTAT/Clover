import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  commands,
  type AdoptStackInput,
  type CreateStackInput,
  type StackSummary,
  type DeleteStackOptions,
  type UpdateStackInput,
} from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'

export function useStacks(envId: string, enabled = true) {
  return useQuery({ queryKey: qk.stacks(envId), queryFn: () => commands.listStacks(envId), enabled })
}

export function useStackDetail(envId: string, stackId: string) {
  return useQuery({
    queryKey: qk.stackDetail(envId, stackId),
    queryFn: () => commands.getStackDetail(envId, stackId),
    gcTime: 0,
  })
}

function driftKey(envId: string, stackId: string) {
  return [...qk.stackDetail(envId, stackId), 'drift'] as const
}

export function useStackDrift(envId: string, stackId: string, enabled: boolean) {
  return useQuery({
    queryKey: driftKey(envId, stackId),
    queryFn: () => commands.checkStackDrift(envId, stackId),
    enabled,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  })
}

export function useReloadStack(envId: string, stackId: string) {
  const qc = useQueryClient()
  return useInvalidatingMutation({
    mutationFn: () => commands.reloadStackFromDisk(envId, stackId),
    gcTime: 0,
    onSuccess: async (data) => {
      await qc.cancelQueries({ queryKey: qk.stackDetail(envId, stackId) })
      qc.setQueryData(qk.stackDetail(envId, stackId), data)
      await qc.invalidateQueries({ queryKey: driftKey(envId, stackId) })
    },
    onSettled: () => qc.invalidateQueries({ queryKey: qk.stacks(envId), exact: true }),
  })
}

export function useDiscoverExternalStacks(envId: string) {
  return useQuery({ queryKey: qk.externalStacks(envId), queryFn: () => commands.discoverExternalStacks(envId) })
}

export function useComposeCli(envId: string) {
  return useQuery({ queryKey: qk.composeCli(envId), queryFn: () => commands.detectComposeCli(envId), retry: false })
}

export function useStackLogs(
  envId: string,
  stackId: string,
  tail: number,
  timestamps: boolean,
  service: string | null,
  enabled = true
) {
  return useQuery({
    enabled,
    queryKey: qk.stackLogs(envId, stackId, tail, timestamps, service),
    queryFn: () => commands.getStackLogs(envId, stackId, tail, timestamps, service),
    staleTime: 0,
    gcTime: 0,
  })
}

// Creation can persist a stack before an optional deployment fails.
export function invalidateCreatedStack(qc: QueryClient, envId: string) {
  return Promise.all([qk.stacks(envId), qk.dashboard(envId)].map((queryKey) => qc.invalidateQueries({ queryKey })))
}

export function useCreateStack(envId: string, onSuccess: (stack: StackSummary) => void) {
  const qc = useQueryClient()
  return useInvalidatingMutation({
    onSuccess,
    mutationFn: (input: CreateStackInput) => commands.createStack(envId, input),
    gcTime: 0,
    onSettled: () => invalidateCreatedStack(qc, envId),
  })
}

export function useUpdateStack(envId: string, stackId: string) {
  const qc = useQueryClient()
  return useInvalidatingMutation({
    mutationFn: (input: UpdateStackInput) => commands.updateStack(envId, stackId, input),
    gcTime: 0,
    onSuccess: (data) => {
      qc.setQueryData(qk.stackDetail(envId, stackId), data)
      return qc.invalidateQueries({ queryKey: driftKey(envId, stackId) })
    },
    onSettled: () => qc.invalidateQueries({ queryKey: qk.stacks(envId), exact: true }),
  })
}

export function useAdoptStack(envId: string) {
  return useInvalidatingMutation({
    mutationFn: (input: AdoptStackInput) => commands.adoptStack(envId, input),
    gcTime: 0,
    invalidate: [qk.stacks(envId), qk.externalStacks(envId), qk.dashboard(envId)],
  })
}

export function useDeleteStack(envId: string, stackId: string) {
  const qc = useQueryClient()
  return useInvalidatingMutation({
    mutationFn: (opts: DeleteStackOptions) => commands.deleteStack(envId, stackId, opts),
    invalidate: [qk.externalStacks(envId), qk.containers(envId), qk.dashboard(envId), qk.appstoreUpdates(envId)],
    // Avoid a detail request for a deleted stack while the dialog is closing.
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.stacks(envId), exact: true }),
  })
}
