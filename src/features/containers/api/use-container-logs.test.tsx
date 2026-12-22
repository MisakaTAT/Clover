import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, vi, expect } from 'vitest'
import { commands, type LogFrame } from '@/types/app-bindings'
import { useContainerLogs } from '@/features/containers/api/use-container-logs'

function Probe({ tail }: { tail: number }) {
  const { lines, status } = useContainerLogs(
    'env',
    'ctr',
    tail,
    tail === 200,
    tail === 200 ? 'stderr' : 'all',
    0,
    true,
    0
  )
  return (
    <div>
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
