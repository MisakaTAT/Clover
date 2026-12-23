import {
  queryOptions,
  type QueryClient,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import i18n from '@/app/i18n'
import {
  commands,
  type CreateEnvironmentInput_Deserialize,
  type EnvironmentConnectionTest_Deserialize,
  type UpdateEnvironmentInput_Deserialize,
} from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { toast } from '@/shared/components/toast'
import { discardImageTasks } from '@/features/images/model/image-tasks'
import { discardStackOperation } from '@/features/stacks/api/use-stack-operation'
import { dockerAccessOptions } from '@/features/engine/api/use-docker-access'
import { getErrorCode, toastAppError } from '@/shared/lib/errors'
import type { Environment } from '@/features/environments/model/environment-schema'

const environmentOptions = {
  queryKey: qk.environments(),
  queryFn: () => commands.listEnvironments(),
  staleTime: 30_000,
}

export function useEnvironments() {
  return useQuery(environmentOptions)
}

function sshHosts(environments: Environment[]) {
  return environments.flatMap(({ id, name, connection: c }) =>
    c.kind === 'ssh' ? [{ id, name, host: c.host, port: c.port }] : []
  )
}
export type SshHost = ReturnType<typeof sshHosts>[number]

export function useSshEnvironments() {
  return useQuery({ ...environmentOptions, select: sshHosts })
}

export function useCreateEnvironment() {
  return useInvalidatingMutation({
    mutationFn: (input: CreateEnvironmentInput_Deserialize) => commands.createEnvironment(input),
    invalidate: [qk.environments()],
    gcTime: 0,
  })
}

export function useUpdateEnvironment() {
  const client = useQueryClient()
  return useInvalidatingMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateEnvironmentInput_Deserialize }) =>
      commands.updateEnvironment(id, input),
    gcTime: 0,
    invalidate: ({ data: changed }) => (changed ? [qk.environments(), qk.portForwards()] : [qk.environments()]),
    onSuccess: (changed, { id }) => {
      if (!changed) return
      discardImageTasks(id)
      discardStackOperation(client, id)
      return client.resetQueries({ queryKey: qk.environment(id) })
    },
  })
}

export function useDeleteEnvironment() {
  const client = useQueryClient()
  return useInvalidatingMutation({
    mutationFn: (id: string) => commands.deleteEnvironment(id),
    onSuccess: (_, id) => {
      client.setQueryData<Environment[]>(qk.environments(), (list) => list?.filter((item) => item.id !== id))
      discardImageTasks(id)
      discardStackOperation(client, id)
      client.removeQueries({ queryKey: qk.environment(id) })
    },
    invalidate: [qk.environments(), qk.portForwards(), qk.jobs()],
  })
}

export function useTestEnvironmentConnection() {
  const client = useQueryClient()
  return useMutation({
    gcTime: 0,
    mutationFn: (input: EnvironmentConnectionTest_Deserialize) => commands.testEnvironmentConnection(input),
    onSuccess: (version) => {
      toast.success(i18n.t('ui.env.success'), {
        description: version ? `Docker ${version}` : undefined,
      })
    },
    onError: (error) => {
      toastAppError(error, i18n.t('ui.environmentDialog.testFailed'))
    },
    onSettled: (_, __, input) => {
      if (input.source === 'saved') void client.invalidateQueries({ queryKey: qk.dockerAccess(input.id) })
    },
  })
}

export function useDetectLocalSockets() {
  return useQuery({ queryKey: qk.localSockets(), queryFn: () => commands.detectLocalSockets(), staleTime: 0 })
}

export function useSshConfigHosts() {
  return useQuery({ queryKey: qk.sshConfigHosts(), queryFn: () => commands.listSshConfigHosts(), staleTime: 0 })
}

export interface EnvironmentHealth {
  status: 'online' | 'offline' | 'checking'
  counts?: string
}

function healthInterval(error: unknown, failures: number) {
  if (!error) return 30_000
  if (getErrorCode(error).startsWith('ssh.host_key')) return false
  return Math.min(300_000, 30_000 * 2 ** Math.max(0, failures - 1))
}

export function prefetchEnvironmentHealth(client: QueryClient, id: string) {
  const options = dockerAccessOptions(id)
  const state = client.getQueryState(options.queryKey)
  // Failed queries have no fresh data. Respect the same retry delay as the management page.
  if (state?.status === 'error') {
    const interval = healthInterval(state.error, state.fetchFailureCount)
    if (!interval || Date.now() - state.errorUpdatedAt < interval) return
  }
  void client.prefetchQuery(options)
}

export function useEnvironmentHealth(environments: Environment[], manage = false) {
  const results = useQueries({
    queries: environments.map(({ id }) =>
      queryOptions({
        ...dockerAccessOptions(id),
        enabled: manage,
        refetchInterval: ({ state }) => manage && healthInterval(state.error, state.fetchFailureCount),
      })
    ),
  })
  const health = new Map<string, EnvironmentHealth>()
  results.forEach(({ data, isError, isPending }, index) => {
    const { id } = environments[index]
    health.set(id, {
      status: isPending ? 'checking' : isError ? 'offline' : 'online',
      counts: data && !isError ? `${data.containers_running} / ${data.containers}` : undefined,
    })
  })
  return health
}
