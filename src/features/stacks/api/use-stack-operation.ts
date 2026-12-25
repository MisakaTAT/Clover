import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { StackSummary, DeploymentRequest } from '@/types/app-bindings'
import { useTasks, isActive } from '@/features/tasks/model/tasks'
import { startDeployment, type DeploymentTask } from '@/features/stacks/model/deployment'

type StackAction<T = DeploymentRequest> = T extends { stack_id: string } ? Omit<T, 'stack_id'> : never

export function useStackOperation(envId: string) {
  const qc = useQueryClient()
  const [selected, select] = useState('')
  const tasks = useTasks().filter((t): t is DeploymentTask => t.kind === 'stack' && t.envId === envId)
  const current = tasks.find(isActive) ?? tasks[0]
  const task = tasks.find((item) => item.id === selected)
  const busy = !!current && isActive(current)
  function start(name: string, request: DeploymentRequest) {
    const next = startDeployment(qc, envId, name, request)
    if (next) select(next.id)
    return next
  }
  function run(stack: Pick<StackSummary, 'name' | 'id'>, action: StackAction) {
    return start(stack.name, { ...action, stack_id: stack.id })
  }
  const setOpen = (open: boolean) => select(open ? (current?.id ?? '') : '')
  return { task, busy, start, run, setOpen, select, current }
}
