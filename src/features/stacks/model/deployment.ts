import { Channel } from '@tauri-apps/api/core'
import type { QueryClient } from '@tanstack/react-query'
import {
  commands,
  type DeploymentFrame,
  type DeploymentRequest,
  type StackDetail,
  type DeploymentStep,
} from '@/types/app-bindings'
import { beginTask, getTasks, isActive, type Task } from '@/features/tasks/model/tasks'
import { qk } from '@/shared/api/query-keys'
import { ComposeOutput } from '@/features/stacks/model/compose-output'
import { getErrorCode, normalizeAppError, toastAppError } from '@/shared/lib/errors'

export type DeploymentTask = Extract<Task, { kind: 'stack' }>
const titles = {
  up: 'ui.stacks.up',
  restart: 'ui.containers.restart',
  down: 'ui.stacks.down',
  pull: 'ui.stacks.pull',
  force_up: 'ui.stacks.forceUp',
  build: 'ui.stacks.build',
  scale: 'ui.stacks.scale',
  install: 'ui.common.install',
  upgrade_app: 'ui.appstore.upgrade',
  create: 'ui.stacks.deploy',
} as const
export class Deployment {
  readonly output = new ComposeOutput(512 * 1024)
  readonly kind: DeploymentRequest['kind']
  readonly template?: { source: string; key: string; version: string }
  readonly saving: boolean
  readonly retryRequest?: DeploymentRequest
  stackId?: string
  saved = false
  step?: DeploymentStep
  private listeners = new Set<() => void>()
  private revision = 0
  private handle?: string
  private stopping = false
  private finished = false
  private task?: ReturnType<typeof beginTask>
  constructor(
    readonly envId: string,
    readonly name: string,
    request: DeploymentRequest
  ) {
    this.kind = request.kind
    this.saving = request.kind === 'up' && !!request.config
    if (request.kind === 'upgrade_app') this.stackId = request.input.stack_id
    if ('stack_id' in request) {
      this.stackId = request.stack_id
      // Keep the service and flags for retry without retaining the editor's secrets.
      this.retryRequest = request.kind === 'up' ? { ...request, config: null } : request
    }
    if (request.kind === 'install')
      this.template = { source: request.input.source_id, key: request.input.app_key, version: request.input.version }
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  snapshot = () => this.revision
  private publish() {
    this.revision++
    this.listeners.forEach((fn) => fn())
  }
  private async stop(id: string) {
    try {
      await commands.cancelDeployment(id)
    } catch (error) {
      if (this.finished) return
      this.stopping = false
      this.task?.update({ state: 'running' })
      toastAppError(error)
    }
  }
  cancel = () => {
    if (this.finished || this.stopping) return
    this.stopping = true
    this.task?.update({ state: 'cancelling' })
    if (this.handle) void this.stop(this.handle)
  }
  start(qc: QueryClient, request: DeploymentRequest) {
    const env = this.envId
    const title = request.kind === 'up' && request.build ? 'ui.stacks.buildUp' : titles[request.kind]
    const task = beginTask({ envId: env, kind: 'stack', title, name: this.name, deployment: this })
    this.task = task
    const channel = new Channel<DeploymentFrame>()
    let accepted!: (result: { started: true } | { started: false; error: unknown }) => void
    const ready = new Promise<{ started: true } | { started: false; error: unknown }>((resolve) => {
      accepted = resolve
    })
    const attached = () => getTasks().some((item) => item.id === task.id)
    const finish = (error?: unknown) => {
      if (this.finished) return
      this.finished = true
      this.task = undefined
      channel.onmessage = () => {}
      this.output.finish()
      if (error && !this.stackId) this.stackId = normalizeAppError(error).params.stack_id
      accepted(error ? { started: false, error } : { started: true })
      if (!attached()) return
      const state = !error ? 'completed' : getErrorCode(error) === 'stack.cancelled' ? 'cancelled' : 'failed'
      task.update({ state, error })
      this.publish()
      if (this.kind === 'install' || this.kind === 'upgrade_app')
        void qc.invalidateQueries({ queryKey: qk.appstoreUpdates(env) })
      for (const key of [
        qk.stacks,
        qk.externalStacks,
        qk.containers,
        qk.images,
        qk.volumes,
        qk.networks,
        qk.dashboard,
        qk.dockerAccess,
        qk.topology,
      ])
        void qc.invalidateQueries({ queryKey: key(env) })
    }
    channel.onmessage = (frame) => {
      if (this.finished) return
      if (frame.type === 'done') {
        finish(frame.payload)
        return
      }
      if (!attached()) return
      switch (frame.type) {
        case 'step':
          this.step = frame.payload
          break
        case 'output':
          this.output.write(frame.payload)
          break
        case 'registered':
          this.stackId = frame.payload
          task.update({})
          void qc.invalidateQueries({ queryKey: qk.stacks(env) })
          break
        case 'saved': {
          this.saved = true
          if (request.kind === 'up' && request.config)
            qc.setQueryData<StackDetail>(
              qk.stackDetail(env, request.stack_id),
              (prev) => prev && { ...prev, ...request.config }
            )
          accepted({ started: true })
          break
        }
      }
      this.publish()
    }
    void commands.startDeployment(env, request, channel).then((id) => {
      if (this.finished) return
      this.handle = id
      if (this.stopping) void this.stop(id)
    }, finish)
    return { id: task.id, ready }
  }
}
export function startDeployment(qc: QueryClient, env: string, name: string, request: DeploymentRequest) {
  const active = getTasks().find((t) => t.kind === 'stack' && t.envId === env && isActive(t))
  if (active) return undefined
  return new Deployment(env, name, request).start(qc, request)
}
