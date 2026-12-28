import { useMemo, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'
import { commands, type Container, type ContainerInlineStats } from '@/types/app-bindings'

function indexStats(stats: ContainerInlineStats[]) {
  return new Map(stats.map((item) => [item.container_id, item]))
}

export function useInlineStats(envId: string, rows: Container[], enabled: boolean) {
  const [ids, setIds] = useState<string[]>([])
  const running = useMemo(() => {
    if (!enabled) return []
    const visible = new Set(ids)
    return rows
      .filter((c) => c.state === 'running' && visible.has(c.id))
      .map((c) => c.id)
      .sort()
  }, [enabled, ids, rows])

  const query = useQuery({
    queryKey: qk.inlineStats(envId, running),
    queryFn: () => commands.listContainersInlineStats(envId, running),
    select: indexStats,
    enabled: running.length > 0,
    placeholderData: keepPreviousData,
    refetchInterval: 4000,
    gcTime: 10_000,
    retry: false,
  })
  return {
    onVisibleRowsChange: enabled ? setIds : undefined,
    stats: query.isError || !running.length ? undefined : query.data,
  }
}
