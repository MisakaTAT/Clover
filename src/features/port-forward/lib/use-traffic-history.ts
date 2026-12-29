import { readingLifetime } from '@/shared/api/recent-metrics'
import { useState } from 'react'

export interface TrafficSample {
  /** 采样时刻（epoch ms） */
  at: number
  tx: number
  rx: number
}

/** 图表横轴保留的采样点数量，配合 1s 采样约等于最近一分钟。 */
export const TRAFFIC_CAPACITY = 60

// Only real pushes advance the chart. Retained values keep their original timestamp.
export function useTrafficHistory(sample?: TrafficSample): TrafficSample[] {
  const [history, setHistory] = useState<TrafficSample[]>([])
  const cutoff = Date.now() - readingLifetime
  const last = history[history.length - 1]
  const hasNew = Boolean(sample && sample.at > cutoff && (!last || sample.at > last.at))
  const hasExpired = history.length > 0 && history[0].at <= cutoff
  if (hasNew || hasExpired) {
    const kept = (hasNew ? history.slice(Math.max(0, history.length - (TRAFFIC_CAPACITY - 1))) : history).filter(
      (point) => point.at > cutoff
    )
    const next = hasNew && sample ? [...kept, sample] : kept
    setHistory(next)
    return next
  }
  return history
}
