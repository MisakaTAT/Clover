import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  commands,
  type CreateStackInput,
  type DeleteStackOptions,
  type RegisterStackDirInput,
  type StackSummary,
  type UpdateStackInput,
  type ValidateStackConfigInput,
} from '@/types/app-bindings'
import { captureEnvironment } from '@/shared/api/environment-session'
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

export function useComposeCli(envId: string, enabled = true) {
  return useQuery({
    queryKey: qk.composeCli(envId),
    queryFn: () => commands.detectComposeCli(envId),
    enabled,
    retry: false,
  })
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
    onMutate: () => captureEnvironment(qc, envId),
    mutationFn: (input: UpdateStackInput) => commands.updateStack(envId, stackId, input),
    gcTime: 0,
    onSuccess: async (data, _, current) => {
      if (!current()) return
      await qc.cancelQueries({ queryKey: qk.stackDetail(envId, stackId), exact: true })
      if (!current()) return
      qc.setQueryData(qk.stackDetail(envId, stackId), data)
      if (data.summary.id !== stackId) {
        qc.setQueryData(qk.stackDetail(envId, data.summary.id), data)
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: qk.stacks(envId), exact: true }),
  })
}

export function usePreviewHostDir(envId: string) {
  return useInvalidatingMutation({
    mutationFn: ({ workingDir, composeFile }: { workingDir: string; composeFile?: string }) =>
      commands.previewHostDir(envId, workingDir, composeFile?.trim() || null),
    gcTime: 0,
  })
}

export function useRegisterStackDir(envId: string) {
  return useInvalidatingMutation({
    mutationFn: (input: RegisterStackDirInput) => commands.registerStackDir(envId, input),
    gcTime: 0,
    invalidate: [qk.stacks(envId), qk.dashboard(envId)],
  })
}

export function useValidateStackConfig(envId: string) {
  return useInvalidatingMutation({
    mutationFn: (input: ValidateStackConfigInput) => commands.validateStackConfig(envId, input),
    gcTime: 0,
  })
}

export function useDeleteStack(envId: string, stackId: string) {
  const qc = useQueryClient()
  return useInvalidatingMutation({
    mutationFn: (opts: DeleteStackOptions) => commands.deleteStack(envId, stackId, opts),
    invalidate: [qk.containers(envId), qk.dashboard(envId)],
    // Avoid a detail request for a deleted stack while the dialog is closing.
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.stacks(envId), exact: true }),
  })
}
