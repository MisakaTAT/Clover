import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  commands,
  type AdoptStackInput,
  type CreateStackInput,
  type DeleteStackOptions,
  type UpdateStackInput,
} from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'

export function useStacks(envId: string) {
  return useQuery({ queryKey: qk.stacks(envId), queryFn: () => commands.listStacks(envId) })
}

export function useStackDetail(envId: string, stackId: string) {
  return useQuery({
    queryKey: qk.stackDetail(envId, stackId),
    queryFn: () => commands.getStackDetail(envId, stackId),
    gcTime: 0,
  })
}

export function useDiscoverExternalStacks(envId: string) {
  return useQuery({ queryKey: qk.externalStacks(envId), queryFn: () => commands.discoverExternalStacks(envId) })
}

export function useComposeCli(envId: string) {
  return useQuery({ queryKey: qk.composeCli(envId), queryFn: () => commands.detectComposeCli(envId) })
}

export function useStackLogs(
  envId: string,
  stackId: string,
  tail: number,
  timestamps: boolean,
  service: string | null
) {
  return useQuery({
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

export function useCreateStack(envId: string) {
  const qc = useQueryClient()
  return useInvalidatingMutation({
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
    onSuccess: (data) => qc.setQueryData(qk.stackDetail(envId, stackId), data),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.stacks(envId) }),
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
    invalidate: [qk.externalStacks(envId), qk.containers(envId), qk.dashboard(envId)],
    // Avoid a detail request for a deleted stack while the dialog is closing.
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.stacks(envId), exact: true }),
  })
}

// These commands only enqueue work. StackOpDone is the refresh boundary.
export function useStackUp(envId: string) {
  return useMutation({ mutationFn: (stackId: string) => commands.stackUp(envId, stackId) })
}

export function useStackDown(envId: string) {
  return useMutation({ mutationFn: (stackId: string) => commands.stackDown(envId, stackId, false) })
}

export function useStackRestart(envId: string) {
  return useMutation({ mutationFn: (stackId: string) => commands.stackRestart(envId, stackId) })
}

export function useStackPullRedeploy(envId: string) {
  return useMutation({ mutationFn: (stackId: string) => commands.stackPullRedeploy(envId, stackId) })
}
