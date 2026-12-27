import { toast } from '@/shared/components/toast'

export type BatchState = 'completed' | 'partial' | 'failed' | 'skipped'

export function batchState(successes: number, failures: number, skipped = 0): BatchState {
  if (failures) return successes ? 'partial' : 'failed'
  return !successes && skipped ? 'skipped' : 'completed'
}

const levels = { completed: 'success', partial: 'warning', failed: 'error', skipped: 'neutral' } as const

export function batchToast(successes: number, failures: number, skipped = 0) {
  return toast[levels[batchState(successes, failures, skipped)]]
}
