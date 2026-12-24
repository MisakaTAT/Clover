import { beginTask } from '@/features/tasks/model/tasks'
import { useState, useSyncExternalStore } from 'react'
import { ComposeOutput } from '@/features/stacks/model/compose-output'
import { skipToken, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { usePageIntent } from '@/shared/hooks/use-page-intent'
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
  taskId: string
  stack: StackSummary
  action: OperationAction
  status: 'inProgress' | 'success' | 'failed'
  draftRejected?: boolean
  error?: unknown
}

// One deployment lock per environment. Only the drawer subscribes to individual chunks.
class StackOperation {
  private log: OperationLog | null = null
  private output?: ComposeOutput
  private detach?: () => void
  private listeners = new Set<() => void>()
  getLog = () => this.log
  getOutput = () => this.output?.text ?? ''
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  private notify() {
    this.listeners.forEach((listener) => listener())
  }

  clear() {
    this.detach?.()
    this.detach = undefined
    this.log = null
    this.output = undefined
    this.notify()
  }

  async run(
    qc: QueryClient,
    envId: string,
    stack: StackSummary,
    action: OperationAction,
    config: UpdateStackInput | null
  ) {
    if (this.log?.status === 'inProgress') return
    const task = beginTask(envId, {
      kind: 'stack',
      stackId: stack.id,
      name: stack.name,
      title: (
        {
          restart: 'ui.containers.restart',
          pull: 'ui.stacks.pull',
          up: 'ui.stacks.up',
          down: 'ui.stacks.down',
        } as const
      )[action],
      release: () => {
        if (this.log?.taskId === task.id) this.clear()
      },
    })
    const current = { taskId: task.id, stack, action, status: 'inProgress' } as const
    const output = new ComposeOutput(512 * 1024)
    this.output = output
    this.log = current
    this.notify()
    let id: string | undefined
    // A fast operation may emit before the IPC response. Other operations (including logs) share the stream.
    const early: OperationEvent[] = []
    const listeners: Promise<() => void>[] = []
    this.detach = () => {
      for (const listener of listeners)
        void listener.then(
          (unlisten) => unlisten(),
          () => undefined
        )
    }
    const finish = (status: 'success' | 'failed', error?: unknown) => {
      if (this.log !== current) return
      this.detach?.()
      this.detach = undefined
      output.finish()
      this.log = { ...current, status, error, draftRejected: !id && config !== null }
      task.update({ state: status === 'failed' ? 'failed' : 'completed', error, output: output.text })
      this.notify()
    }
    const handle = (event: OperationEvent) => {
      if (this.log !== current || event.stack_id !== stack.id) return
      if (!id) {
        early.push(event)
        return
      }
      if (event.op_id !== id) return
      if ('chunk' in event) {
        output.write(event.chunk)
        this.notify()
      } else {
        finish(event.success ? 'success' : 'failed', event.error)
        void qc.invalidateQueries({ queryKey: qk.stacks(envId), exact: true })
        void qc.invalidateQueries({ queryKey: qk.stackDetail(envId, stack.id) })
        void qc.invalidateQueries({ queryKey: qk.containers(envId) })
        void qc.invalidateQueries({ queryKey: qk.dashboard(envId) })
        void qc.invalidateQueries({ queryKey: qk.topology(envId) })
        if (action === 'pull' || action === 'up') void qc.invalidateQueries({ queryKey: qk.images(envId) })
      }
    }
    try {
      listeners.push(events.stackOpOutput.listen(({ payload }) => handle(payload)))
      listeners.push(events.stackOpDone.listen(({ payload }) => handle(payload)))
      await Promise.all(listeners)
      if (this.log !== current) return
      const start = {
        up: () => commands.stackUp(envId, stack.id, config),
        down: () => commands.stackDown(envId, stack.id, false),
        restart: () => commands.stackRestart(envId, stack.id),
        pull: () => commands.stackPullRedeploy(envId, stack.id),
      }
      const result = await start[action]()
      if (this.log !== current) return
      if (config && action === 'up') {
        qc.setQueryData<StackDetail>(qk.stackDetail(envId, stack.id), (prev) => prev && { ...prev, ...config })
      }
      id = result.op_id
      for (const event of early) handle(event)
      early.length = 0
      return { started: true } as const
    } catch (error) {
      finish('failed', error)
      return { started: false, error } as const
    }
  }
}

export function latestStackTask(qc: QueryClient, envId: string) {
  return qc.getQueryData<StackOperation>(qk.stackOperation(envId))?.getLog()?.taskId
}

export function discardStackOperation(qc: QueryClient, envId: string) {
  qc.getQueryData<StackOperation>(qk.stackOperation(envId))?.clear()
}

export function useStackLog(envId: string) {
  // Keep the last operation until the environment cache is cleared, even during a long pull.
  const stream = useQuery({
    queryKey: qk.stackOperation(envId),
    queryFn: skipToken,
    initialData: () => new StackOperation(),
    gcTime: Infinity,
  }).data!
  const log = useSyncExternalStore(stream.subscribe, stream.getLog)
  return { log, stream }
}

export function useStackOperation(envId: string) {
  const qc = useQueryClient()
  const { log, stream } = useStackLog(envId)
  const [open, setOpen] = useState(false)
  usePageIntent('task', (id) => {
    if (id === log?.stack.id) setOpen(true)
  })
  function run(stack: StackSummary, action: OperationAction, config: UpdateStackInput | null = null) {
    setOpen(true)
    return stream.run(qc, envId, stack, action, config)
  }
  const retry =
    log?.status === 'failed' && !log.draftRejected && log.action !== 'down'
      ? () => void run(log.stack, log.action)
      : undefined
  return { log, open, setOpen, run, retry, stream }
}
