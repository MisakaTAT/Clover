import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'
import {
  commands,
  events,
  type UpdateStackInput,
  type StackDetail,
  type StackOpDone,
  type StackOpOutput,
  type StackSummary,
} from '@/types/app-bindings'

type OperationAction = 'up' | 'down' | 'restart' | 'pull'
type OperationEvent = StackOpOutput | StackOpDone
export interface OperationLog {
  stack: StackSummary
  action: OperationAction
  output: string
  status: 'inProgress' | 'success' | 'failed'
  error?: unknown
}

export function useStackOperation(envId: string) {
  const qc = useQueryClient()
  const [log, setLog] = useState<OperationLog | null>(null)
  const [open, setOpen] = useState(false)
  const unsubscribe = useRef<(() => void) | null>(null)
  useEffect(() => () => unsubscribe.current?.(), [])

  async function run(stack: StackSummary, action: OperationAction, config: UpdateStackInput | null = null) {
    if (unsubscribe.current) return
    setOpen(true)
    setLog({ stack, action, output: '', status: 'inProgress' })
    let id: string | undefined
    // Events can precede the command response. Logs also emit events for this stack.
    const early: OperationEvent[] = []
    function handle(event: OperationEvent) {
      if (unsubscribe.current !== stop || event.stack_id !== stack.id) return
      if (!id) {
        early.push(event)
        return
      }
      if (event.op_id !== id) return
      if ('chunk' in event) {
        setLog((prev) => prev && { ...prev, output: (prev.output + event.chunk).slice(-512 * 1024) })
      } else {
        stop()
        setLog((prev) => prev && { ...prev, status: event.success ? 'success' : 'failed', error: event.error })
        void qc.invalidateQueries({ queryKey: qk.stacks(envId), exact: true })
        void qc.invalidateQueries({ queryKey: qk.stackDetail(envId, stack.id) })
        void qc.invalidateQueries({ queryKey: qk.containers(envId) })
      }
    }
    const listeners = [
      events.stackOpOutput.listen(({ payload }) => handle(payload)),
      events.stackOpDone.listen(({ payload }) => handle(payload)),
    ]
    function stop() {
      unsubscribe.current = null
      for (const listener of listeners)
        void listener.then(
          (unlisten) => unlisten(),
          () => undefined
        )
    }
    unsubscribe.current = stop
    try {
      await Promise.all(listeners)
      if (unsubscribe.current !== stop) return
      const start = {
        up: () => commands.stackUp(envId, stack.id, config),
        down: () => commands.stackDown(envId, stack.id, false),
        restart: () => commands.stackRestart(envId, stack.id),
        pull: () => commands.stackPullRedeploy(envId, stack.id),
      }
      const result = await start[action]()
      // The host has persisted both files before it returns an operation ID.
      if (config && action === 'up') {
        qc.setQueryData<StackDetail>(qk.stackDetail(envId, stack.id), (prev) => prev && { ...prev, ...config })
      }
      id = result.op_id
      for (const event of early) handle(event)
      early.length = 0
      return { started: true } as const
    } catch (error) {
      if (unsubscribe.current !== stop) return
      stop()
      setLog((prev) => prev && { ...prev, status: 'failed', error })
      return { started: false, error } as const
    }
  }
  return { log, open, setOpen, run }
}
