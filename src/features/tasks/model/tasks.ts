import { useSyncExternalStore } from 'react'
import type { ParseKeys } from 'i18next'
import type { ImageTask } from '@/features/images/model/image-tasks'
import type { CleanupStep } from '@/features/engine/api/use-disk-cleanup'
import type { AppstoreSyncProgress, GitSyncResult } from '@/types/app-bindings'

export type TaskState = 'running' | 'cancelling' | 'cancelled' | 'failed' | 'partial' | 'completed'
export const taskStateLabels = {
  running: 'ui.tasks.running',
  cancelling: 'ui.tasks.cancelling',
  cancelled: 'ui.tasks.cancelled',
  failed: 'ui.tasks.failed',
  completed: 'ui.tasks.completed',
  partial: 'ui.tasks.partial',
} as const

export function batchState(successes: number, failures: number) {
  return failures === 0 ? 'completed' : successes > 0 ? 'partial' : 'failed'
}

export function isActive(task: { state: TaskState }) {
  return task.state === 'running' || task.state === 'cancelling'
}
export interface TaskInfo {
  id: string
  envId: string | null
  state: TaskState
  error?: unknown
}
type Operation = { title: ParseKeys; name: string } & (
  | { kind: 'stack'; stackId: string; output?: string; release?: () => void }
  | { kind: 'report'; reportId?: string }
  | { kind: 'git'; force: boolean; result?: GitSyncResult }
  | { kind: 'transfer'; path: string; target: string; destination?: string; bytes?: number; total?: number }
  | { kind: 'cleanup'; steps?: CleanupStep[] }
  | { kind: 'templates'; sync?: AppstoreSyncProgress }
)
export type OperationTask = TaskInfo & Operation
export type Task = ImageTask | OperationTask
const limit = 20
let snapshot: Task[] = []
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
export const getTasks = () => snapshot
let images: ImageTask[] = []
const getImages = () => images
export function useImageSnapshot() {
  return useSyncExternalStore(subscribe, getImages)
}
export function useTasks() {
  return useSyncExternalStore(subscribe, getTasks)
}
export function useTask<K extends Task['kind']>(kind: K, envId: string | null, id?: string) {
  return useSyncExternalStore(subscribe, () =>
    snapshot.find(
      (task): task is Extract<Task, { kind: K }> =>
        task.kind === kind && task.envId === envId && (id ? task.id === id : isActive(task))
    )
  )
}
function publish(next: Task[]) {
  const previous = snapshot
  snapshot = next
  const nextImages = next.filter((item): item is ImageTask => item.kind === 'image')
  if (images.length !== nextImages.length || images.some((task, i) => task !== nextImages[i])) images = nextImages
  for (const task of previous) {
    if (task.kind === 'stack' && !next.some((row) => row.id === task.id)) task.release?.()
  }
  listeners.forEach((fn) => fn())
}
export function addTask(task: Task) {
  publish([task, ...snapshot])
}
// Terminal transitions define completion order, even across environments.
export function replaceTask(task: Task) {
  const previous = snapshot.find((item) => item.id === task.id)
  if (!previous || !isActive(previous)) return
  if (isActive(task)) return publish(snapshot.map((item) => (item.id === task.id ? task : item)))
  const rest = snapshot.filter((item) => item.id !== task.id)
  publish([...rest.filter(isActive), task, ...rest.filter((row) => !isActive(row)).slice(0, limit - 1)])
}
export function clearFinished() {
  publish(snapshot.filter(isActive))
}
export function discardTasks(envId: string) {
  const removed = snapshot.filter((task) => task.envId === envId)
  publish(snapshot.filter((task) => task.envId !== envId))
  for (const task of removed) if (task.kind === 'image' && isActive(task)) task.cancel()
}

type Patch = {
  state?: TaskState
  error?: unknown
  output?: string
  steps?: CleanupStep[]
  sync?: AppstoreSyncProgress
  bytes?: number
  total?: number
  result?: GitSyncResult
  reportId?: string
}
export function beginTask(envId: string | null, operation: Operation) {
  const id = crypto.randomUUID()
  let task: OperationTask = { ...operation, id, envId, state: 'running' }
  addTask(task)
  function update(patch: Patch) {
    if (!isActive(task)) return
    task = { ...task, ...patch }
    replaceTask(task)
  }
  return { id, update }
}
export async function trackTask<R>(
  envId: string | null,
  operation: Operation,
  run: (update: (patch: Patch) => void, id: string) => Promise<R>
) {
  const { update, id } = beginTask(envId, operation)
  try {
    const result = await run(update, id)
    update({ state: 'completed' })
    return result
  } catch (error) {
    update({ state: 'failed', error })
    throw error
  }
}
