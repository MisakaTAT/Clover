import { useMemo } from 'react'
import {
  queryOptions,
  type QueryClient,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import i18n from '@/app/i18n'
import { commands, type EnvironmentConnectionTest, type EnvironmentInput, type HostOsInfo } from '@/types/app-bindings'
import { clearEnvironment } from '@/shared/api/environment-session'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { toast } from '@/shared/components/toast'
import { discardTasks } from '@/features/tasks/model/tasks'
import { dockerAccessOptions, dockerHealthInterval } from '@/features/engine/api/use-docker-access'
import { toastAppError } from '@/shared/lib/errors'
import type { Environment } from '@/features/environments/model/environment-schema'

const environmentOptions = {
  queryKey: qk.environments(),
  queryFn: () => commands.listEnvironments(),
  staleTime: 30_000,
}

export function useEnvironments() {
  return useQuery(environmentOptions)
}

export function sshHosts(environments: Pick<Environment, 'id' | 'name' | 'connection'>[]) {
  return environments.flatMap(({ id, name, connection: c }) =>
    c.kind === 'ssh' ? [{ id, name, host: c.host, port: c.port, jumps: jumpHosts(c.proxy_jump) }] : []
  )
}

function jumpHosts(spec?: string | null) {
  if (!spec) return []
  return spec.split(',').flatMap((part) => {
    const match = /^(?:[^@:\s/[\]]+@)?(?:\[([^\]]+)\]|([^@:\s[\]]+))(?::(\d+))?$/.exec(part.trim())
    if (!match) return []
    return [{ host: match[1] || match[2], port: Number(match[3] ?? 22) }]
  })
}
export type SshHost = ReturnType<typeof sshHosts>[number]

export function useSshEnvironments() {
  return useQuery({ ...environmentOptions, select: sshHosts })
}

export function useCreateEnvironment() {
  return useInvalidatingMutation({
    mutationFn: (input: EnvironmentInput) => commands.createEnvironment(input),
    invalidate: [qk.environments()],
    gcTime: 0,
  })
}

export async function resetEnvironment(client: QueryClient, id: string) {
  discardTasks(id)
  await clearEnvironment(client, id)
}

export function useUpdateEnvironment() {
  const client = useQueryClient()
  return useInvalidatingMutation({
    mutationFn: async ({ id, input }: { id: string; input: EnvironmentInput }) => {
      const changed = await commands.updateEnvironment(id, input)
      if (changed) await resetEnvironment(client, id)
      return changed
    },
    gcTime: 0,
    invalidate: ({ data: changed }) => (changed ? [qk.environments(), qk.portForwards()] : [qk.environments()]),
  })
}

export function useDeleteEnvironment() {
  const client = useQueryClient()
  return useInvalidatingMutation({
    mutationFn: (id: string) => commands.deleteEnvironment(id),
    onSuccess: (_, id) => {
      client.setQueryData<Environment[]>(qk.environments(), (list) => list?.filter((item) => item.id !== id))
      discardTasks(id)
      return clearEnvironment(client, id, true)
    },
    invalidate: [qk.environments(), qk.portForwards(), qk.jobs()],
  })
}

export function useTestEnvironmentConnection() {
  const client = useQueryClient()
  return useMutation({
    gcTime: 0,
    mutationFn: (input: EnvironmentConnectionTest) => commands.testEnvironmentConnection(input),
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

export function useSshConfigHosts(enabled: boolean) {
  return useQuery({
    queryKey: qk.sshConfigHosts(),
    queryFn: () => commands.listSshConfigHosts(),
    staleTime: 0,
    enabled,
  })
}

export interface EnvironmentHealth {
  status: 'online' | 'offline' | 'checking'
  error?: unknown
  counts?: string
  hostOs?: HostOsInfo | null
}

export function prefetchEnvironmentHealth(client: QueryClient, id: string) {
  const options = dockerAccessOptions(id)
  const query = client.getQueryCache().find({ queryKey: options.queryKey })
  // Failed queries have no fresh data. Respect the same retry delay as the management page.
  if (query?.state.status === 'error') {
    const interval = dockerHealthInterval(query)
    if (!interval || Date.now() - query.state.errorUpdatedAt < interval) return
  }
  void client.prefetchQuery(options)
}

export function useEnvironmentHealth(environments: Environment[], manage = false) {
  const results = useQueries({
    queries: environments.map(({ id }) =>
      queryOptions({
        ...dockerAccessOptions(id),
        enabled: manage,
        refetchInterval: manage && dockerHealthInterval,
      })
    ),
    combine: (queries) =>
      queries.map(({ data, isError, isPending, error }): EnvironmentHealth => ({
        status: isPending ? 'checking' : isError ? 'offline' : 'online',
        hostOs: data?.host_os,
        error,
        counts: !isError && data ? `${data.containers_running} / ${data.containers}` : undefined,
      })),
  })
  return useMemo(() => new Map(environments.map(({ id }, index) => [id, results[index]])), [environments, results])
}
