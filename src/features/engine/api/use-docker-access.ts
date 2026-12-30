import { useCallback, useState } from 'react'
import { isCancelledError, skipToken, useMutation, useQuery, useQueryClient, queryOptions } from '@tanstack/react-query'
import i18n from '@/app/i18n'
import { commands } from '@/types/app-bindings'
import { getErrorCode, isPermissionRelatedError, normalizeAppError, toastAppError } from '@/shared/lib/errors'
import { toast } from '@/shared/components/toast'
import { captureEnvironment } from '@/shared/api/environment-session'
import { qk } from '@/shared/api/query-keys'

type DockerStatus = 'checking' | 'ok' | 'no_permission' | 'no_docker' | 'error'

const probeIntervalMs = 30_000
const maxProbeIntervalMs = 300_000

// A new poll resets fetchFailureCount and clears the error when there's no cached data.
const failedProbes = new WeakMap<object, { count: number; error: unknown }>()

export function dockerHealthInterval(query: { state: { error: unknown } }) {
  const { error } = query.state
  if (!error) return probeIntervalMs
  const { code, kind } = normalizeAppError(error)
  if (code.startsWith('ssh.host_key') || kind === 'validation' || isPermissionRelatedError(error)) return false
  return Math.min(maxProbeIntervalMs, probeIntervalMs * 2 ** ((failedProbes.get(query)?.count ?? 1) - 1))
}

// Initial checks and recovery run full diagnostics. Healthy probes reuse the pooled transport.
export function dockerAccessOptions(envId: string) {
  return queryOptions({
    queryKey: qk.dockerAccess(envId),
    queryFn: async ({ client, queryKey, signal }) => {
      const query = client.getQueryCache().find({ queryKey })!
      if (!query.state.errorUpdateCount || query.state.status === 'success') failedProbes.delete(query)
      const previous = failedProbes.get(query)
      const check = query.state.status === 'success' ? commands.getDockerInfo : commands.checkDockerAccess
      try {
        const info = await check(envId)
        failedProbes.delete(query)
        return info
      } catch (error) {
        if (!signal.aborted) failedProbes.set(query, { count: (previous?.count ?? 0) + 1, error })
        throw error
      }
    },
    staleTime: probeIntervalMs,
    retry: false,
  })
}

export function useDockerAccess(envId: string, enabled = true) {
  const client = useQueryClient()
  const options = dockerAccessOptions(envId)
  const query = useQuery({
    ...options,
    enabled,
    refetchInterval: (current) => (current.state.error ? dockerHealthInterval(current) : false),
  })
  const current = client.getQueryCache().find({ queryKey: options.queryKey })
  const failure = current && failedProbes.get(current)
  const error = query.error ?? (query.isPending ? failure?.error : null)
  const retrying = query.isFetching && !!error
  // SSH handshakes use 12s. SSH socket I/O and Docker HTTP requests use 90s.
  const errorCode = getErrorCode(error)
  const timeoutSeconds = errorCode.startsWith('ssh.') && errorCode !== 'ssh.connection_lost' ? 12 : 90
  const interval = enabled && query.error && !query.isFetching && current && dockerHealthInterval(current)
  const retryAt = interval ? query.errorUpdatedAt + interval : undefined
  const [manualRetry, setManualRetry] = useState(0)

  const check = useCallback(
    async (notify = false) => {
      await client.cancelQueries({ queryKey: options.queryKey, exact: true })
      const result = await query.refetch()
      if (isCancelledError(result.error)) return
      if (!result.error) {
        if (notify) toast.success(i18n.t('ui.dockerAccess.ok'))
        return
      }
      const e = result.error
      const code = getErrorCode(e)
      if (notify) {
        if (code === 'docker.permission_denied') {
          toastAppError(e, i18n.t('ui.dockerAccess.denied'))
        } else if (code === 'docker.unavailable') {
          toastAppError(e, i18n.t('ui.dockerAccess.missing'))
        } else {
          toastAppError(e, i18n.t('ui.dockerAccess.failed'))
        }
      }
    },
    [client, options.queryKey, query]
  )

  const status: DockerStatus =
    query.isLoading && !error
      ? 'checking'
      : error
        ? getErrorCode(error) === 'docker.permission_denied'
          ? 'no_permission'
          : getErrorCode(error) === 'docker.unavailable'
            ? 'no_docker'
            : 'error'
        : 'ok'

  return {
    status,
    recheck: check,
    restartRetry: () => setManualRetry((current) => current + 1),
    manualRetry,
    ok: status === 'ok',
    info: query.data,
    error,
    retryAt,
    retrying,
    timeoutSeconds,
  }
}

export function useDockerDaemonSettings(envId: string, enabled = true) {
  return useQuery({
    queryKey: qk.dockerDaemon(envId),
    queryFn: () => commands.getDockerDaemonSettings(envId),
    enabled,
  })
}

type DaemonState = 'saved' | 'pending' | 'recovering'

const daemonStateKey = (envId: string) => [...qk.environment(envId), 'daemon-state'] as const

// The settings file cannot tell us whether Docker has reloaded it. Track saves in this session only.
export function useDaemonState(envId: string) {
  return useQuery<DaemonState>({
    queryKey: daemonStateKey(envId),
    queryFn: skipToken,
    initialData: 'saved',
    gcTime: Infinity,
  }).data
}

export function useUpdateDockerDaemonSettings(envId: string) {
  const client = useQueryClient()
  return useMutation({
    onMutate: () => captureEnvironment(client, envId),
    mutationKey: [...qk.dockerDaemon(envId), 'save'],
    gcTime: 0,
    mutationFn: (params: Parameters<typeof commands.updateDockerDaemonSettings>[1]) =>
      commands.updateDockerDaemonSettings(envId, params),
    onSuccess: (_, __, current) => {
      if (!current()) return
      client.setQueryData<DaemonState>(daemonStateKey(envId), 'pending')
      return client.invalidateQueries({ queryKey: qk.dockerDaemon(envId) })
    },
  })
}

export class DockerRecoveryError extends Error {}

export function useRestartDockerDaemon(envId: string) {
  const client = useQueryClient()
  return useMutation({
    onMutate: () => captureEnvironment(client, envId),
    mutationKey: [...qk.dockerDaemon(envId), 'restart'],
    gcTime: 0,
    mutationFn: async (request: { checkOnly: true } | { password: string | null }) => {
      if ('checkOnly' in request) return commands.checkDockerAccess(envId)
      await commands.restartDockerDaemon(envId, request.password)
      // Probing through the workspace query would unmount the editor on the first failed attempt.
      for (let attempt = 1; ; attempt++) {
        try {
          return await commands.checkDockerAccess(envId)
        } catch {
          if (attempt === 20) throw new DockerRecoveryError(i18n.t('ui.daemon.restartPending'))
          await new Promise((resolve) => setTimeout(resolve, 1000))
        }
      }
    },
    onSuccess: async (info, _, current) => {
      if (!current()) return
      client.setQueryData<DaemonState>(daemonStateKey(envId), 'saved')
      client.setQueryData(qk.dockerAccess(envId), info)
      await Promise.all(
        [qk.dashboard(envId), qk.dockerDaemon(envId)].map((queryKey) => client.invalidateQueries({ queryKey }))
      )
    },
    onError: (error, _, current) => {
      if (current?.() && error instanceof DockerRecoveryError) {
        client.setQueryData<DaemonState>(daemonStateKey(envId), 'recovering')
        void client.invalidateQueries({ queryKey: qk.dockerAccess(envId), refetchType: 'none' })
      }
    },
  })
}
