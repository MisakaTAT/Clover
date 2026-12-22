import { useCallback } from 'react'
import { useQuery, queryOptions } from '@tanstack/react-query'
import i18n from '@/app/i18n'
import { commands } from '@/types/app-bindings'
import { getErrorCode, toastAppError } from '@/shared/lib/errors'
import { toast } from '@/shared/components/toast'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'

type DockerStatus = 'checking' | 'ok' | 'no_permission' | 'no_docker' | 'error'

// Initial checks and recovery run full diagnostics. Healthy probes reuse the pooled transport.
export function dockerAccessOptions(envId: string) {
  return queryOptions({
    queryKey: qk.dockerAccess(envId),
    queryFn: ({ client, queryKey }) =>
      client.getQueryState(queryKey)?.status === 'success'
        ? commands.getDockerInfo(envId)
        : commands.checkDockerAccess(envId),
    staleTime: 30_000,
    retry: false,
  })
}

export function useDockerAccess(envId: string, enabled = true) {
  const query = useQuery({ ...dockerAccessOptions(envId), enabled })

  const check = useCallback(
    async (notify = false) => {
      const result = await query.refetch()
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
    [query]
  )

  const status: DockerStatus = query.isLoading
    ? 'checking'
    : query.error
      ? getErrorCode(query.error) === 'docker.permission_denied'
        ? 'no_permission'
        : getErrorCode(query.error) === 'docker.unavailable'
          ? 'no_docker'
          : 'error'
      : 'ok'

  return { status, recheck: check, ok: status === 'ok', info: query.data, error: query.error }
}

export function useDockerDaemonSettings(envId: string, enabled = true) {
  return useQuery({
    queryKey: qk.dockerDaemon(envId),
    queryFn: () => commands.getDockerDaemonSettings(envId),
    enabled,
  })
}

export function useUpdateDockerDaemonSettings(envId: string) {
  return useInvalidatingMutation({
    mutationFn: (params: Parameters<typeof commands.updateDockerDaemonSettings>[1]) =>
      commands.updateDockerDaemonSettings(envId, params),
    invalidate: [qk.dockerDaemon(envId), qk.dockerAccess(envId), qk.dashboard(envId)],
  })
}

export function useRestartDockerDaemon(envId: string) {
  return useInvalidatingMutation({
    mutationFn: (password: string | null) => commands.restartDockerDaemon(envId, password),
    invalidate: [qk.dockerAccess(envId), qk.dashboard(envId), qk.dockerDaemon(envId)],
  })
}
