import { useMemo } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'
import { commands, type Container, type ContainerRestartCount } from '@/types/app-bindings'

function indexRestartCounts(items: ContainerRestartCount[]) {
  return new Map(items.map((item) => [item.container_id, item.restart_count]))
}

export function useRestartCounts(envId: string, rows: Container[], visibleIds: string[], enabled: boolean) {
  const { targets, hasRestarting } = useMemo(() => {
    if (!enabled) return { targets: [] as string[], hasRestarting: false }
    const visible = new Set(visibleIds)
    const matched = rows.filter((c) => visible.has(c.id))
    return {
      targets: matched.map((c) => c.id).sort(),
      hasRestarting: matched.some((c) => c.state === 'restarting'),
    }
  }, [enabled, visibleIds, rows])

  const query = useQuery({
    queryKey: qk.restartCounts(envId, targets),
    queryFn: () => commands.listContainersRestartCounts(envId, targets),
    select: indexRestartCounts,
    enabled: targets.length > 0,
    placeholderData: keepPreviousData,
    refetchInterval: hasRestarting ? 4000 : false,
    gcTime: 10_000,
    retry: false,
  })
  return query.isError || !targets.length ? undefined : query.data
}
