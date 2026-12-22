import { qk } from '@/shared/api/query-keys'
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { commands, type Container } from '@/types/app-bindings'

export function useInlineStats(envId: string, rows: Container[], enabled: boolean) {
  const table = useRef<HTMLDivElement>(null)
  const [ids, setIds] = useState<string[]>([])
  useEffect(() => {
    if (!enabled || !table.current) return
    const visible = new Set<string>()
    let timer: ReturnType<typeof setTimeout>
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = entry.target.querySelector<HTMLElement>('[data-running-id]')?.dataset.runningId
        if (id) {
          if (entry.isIntersecting) visible.add(id)
          else visible.delete(id)
        }
      }
      clearTimeout(timer)
      timer = setTimeout(() => setIds([...visible].sort()), 100)
    })
    table.current.querySelectorAll('[data-running-id]').forEach((el) => {
      const row = el.closest('tr')
      if (row) observer.observe(row)
    })
    return () => {
      observer.disconnect()
      clearTimeout(timer)
    }
  }, [rows, enabled])
  const running = enabled ? ids.filter((id) => rows.some((c) => c.id === id && c.state === 'running')) : []
  const query = useQuery({
    queryKey: qk.inlineStats(envId, running),
    queryFn: () => commands.listContainersInlineStats(envId, running),
    enabled: running.length > 0,
    refetchInterval: 4000,
    gcTime: 0,
    retry: false,
  })
  return { table, stats: query.data }
}
