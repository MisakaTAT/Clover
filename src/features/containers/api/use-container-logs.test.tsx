import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, vi, expect } from 'vitest'
import { commands, type LogFrame } from '@/types/app-bindings'
import { useContainerLogs } from '@/features/containers/api/use-container-logs'
import { maxLogLines } from '@/features/containers/lib/log-view'

function Probe({ tail, enabled = true }: { tail: number; enabled?: boolean }) {
  const { lines, status, clear, truncated } = useContainerLogs({
    envId: 'env',
    containerId: 'ctr',
    tail,
    timestamps: tail === 200,
    stream: tail === 200 ? 'stderr' : 'all',
    seconds: 0,
    follow: true,
    refresh: 0,
    enabled,
  })
  return (
    <div data-truncated={truncated}>
      <button onClick={clear} />
      {status} {lines.map((l) => l.line).join(',')}
    </div>
  )
}

it('reconnects Follow without waiting on a stale start and keeps early data from the new stream', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  const root = createRoot(node)
  let resolveOld!: (id: string) => void
  const old = new Promise<string>((resolve) => {
    resolveOld = resolve
  })
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
  let stale!: (frame: LogFrame) => void
  const start = vi
    .spyOn(commands, 'startLogStreamFiltered')
    .mockImplementationOnce((_env, _id, _query, output) => {
      stale = output.onmessage
      return old
    })
    .mockImplementationOnce(async (_env, _id, _query, output) => {
      stale({ type: 'data', stream: 'stdout', chunk: 'stale\n' })
      output.onmessage({ type: 'data', stream: 'stderr', chunk: 'new error\n' })
      output.onmessage({ type: 'done' })
      return 'new'
    })
  const stop = vi.spyOn(commands, 'stopLogStream').mockResolvedValue(null)
  try {
    await act(async () => root.render(<Probe tail={100} />))
    await act(async () => root.render(<Probe tail={200} />))
    expect(start).toHaveBeenLastCalledWith(
      'env',
      'ctr',
      {
        tail: 200,
        stdout: false,
        stderr: true,
        timestamps: true,
        since: null,
        until: null,
      },
      expect.anything()
    )
    expect(node.textContent).toBe('ended new error')
    await act(async () => resolveOld('old'))
    expect(stop).toHaveBeenCalledWith('old')
  } finally {
    act(() => root.unmount())
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

it('stops the stream while the tab is hidden and ignores late frames after reopening', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
  const node = document.createElement('div')
  const root = createRoot(node)
  const start = vi
    .spyOn(commands, 'startLogStreamFiltered')
    .mockResolvedValueOnce('first')
    .mockResolvedValueOnce('second')
  const stop = vi.spyOn(commands, 'stopLogStream').mockResolvedValue(null)
  try {
    await act(async () => root.render(<Probe tail={100} />))
    const first = start.mock.calls[0][3]
    await act(async () => root.render(<Probe tail={100} enabled={false} />))
    expect(stop).toHaveBeenCalledWith('first')
    expect(start).toHaveBeenCalledTimes(1)
    await act(async () => root.render(<Probe tail={100} />))
    const second = start.mock.calls[1][3]
    act(() => {
      first.onmessage({ type: 'data', stream: 'stdout', chunk: 'old' })
      first.onmessage({ type: 'done' })
      second.onmessage({ type: 'data', stream: 'stdout', chunk: 'new' })
      second.onmessage({ type: 'done' })
    })
    expect(node.textContent).toBe('ended new')
  } finally {
    act(() => root.unmount())
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

it('flags eviction while following and resets the flag when the history is cleared', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
  vi.useFakeTimers()
  const node = document.createElement('div')
  const root = createRoot(node)
  const start = vi.spyOn(commands, 'startLogStreamFiltered').mockResolvedValue('stream')
  vi.spyOn(commands, 'stopLogStream').mockResolvedValue(null)
  try {
    await act(async () => root.render(<Probe tail={100} />))
    const output = start.mock.calls[0][3]
    act(() => {
      output.onmessage({ type: 'data', stream: 'stdout', chunk: 'old\n' + 'new\n'.repeat(maxLogLines) })
      vi.runOnlyPendingTimers()
    })
    expect(node.textContent).toMatch(/^live new/)
    expect(node.querySelector('[data-truncated=true]')).not.toBeNull()
    act(() => node.querySelector('button')!.click())
    expect(node.querySelector('[data-truncated=false]')).not.toBeNull()
  } finally {
    act(() => root.unmount())
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

it('clears queued and partial lines without disconnecting the active stream', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
  const node = document.createElement('div')
  const root = createRoot(node)
  const start = vi.spyOn(commands, 'startLogStreamFiltered').mockResolvedValue('stream')
  const stop = vi.spyOn(commands, 'stopLogStream').mockResolvedValue(null)
  try {
    await act(async () => root.render(<Probe tail={100} />))
    const output = start.mock.calls[0][3]
    act(() => {
      output.onmessage({ type: 'data', stream: 'stdout', chunk: 'old\npartial' })
      node.querySelector('button')!.click()
      output.onmessage({ type: 'data', stream: 'stdout', chunk: 'new\n' })
      output.onmessage({ type: 'done' })
    })
    expect(node.textContent).toBe('ended new')
    expect(start).toHaveBeenCalledOnce()
    expect(stop).not.toHaveBeenCalled()
  } finally {
    act(() => root.unmount())
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
