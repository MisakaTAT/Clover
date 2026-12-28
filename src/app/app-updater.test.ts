import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { commands } from '@/types/app-bindings'
import { toast } from '@/shared/components/toast'
import { createAppUpdater } from '@/app/app-updater'

vi.mock('@/shared/components/toast', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }))

const hour = 3_600_000
function release(version = '1.2.0') {
  return { version, body: 'Release notes', date: null }
}
let stop: (() => void) | undefined
beforeEach(() => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  })
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
  vi.useFakeTimers()
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.spyOn(commands, 'installAppUpdate').mockResolvedValue({ status: 'installed' })
  vi.spyOn(commands, 'restartApp').mockResolvedValue(null)
  vi.spyOn(commands, 'cancelAppUpdate').mockResolvedValue(null)
  vi.spyOn(commands, 'checkAppUpdate').mockResolvedValue(null)
})
afterEach(() => {
  stop?.()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

it('restores the update badge and checks at startup without waiting for cache or focus', async () => {
  const first = createAppUpdater()
  const update = release()
  vi.mocked(commands.checkAppUpdate).mockResolvedValueOnce(update)
  stop = first.start()
  await vi.advanceTimersByTimeAsync(9_999)
  expect(commands.checkAppUpdate).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(first.badge()).toBe(update.version)
  stop()
  const next = createAppUpdater()
  expect(next.snapshot().pendingUpdate?.body).toBe(update.body)
  expect(next.badge()).toBe(update.version)
  stop = next.start()
  await vi.advanceTimersByTimeAsync(9_999)
  expect(commands.checkAppUpdate).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(1)
  expect(commands.checkAppUpdate).toHaveBeenCalledTimes(2)
  vi.mocked(document.hasFocus).mockReturnValue(false)
  await vi.advanceTimersByTimeAsync(hour)
  expect(commands.checkAppUpdate).toHaveBeenCalledTimes(2)
  expect(next.badge()).toBeUndefined()
  expect(toast.success).not.toHaveBeenCalled()
  stop()
  await vi.advanceTimersByTimeAsync(7 * hour)
  expect(commands.checkAppUpdate).toHaveBeenCalledTimes(2)
  await next.check()
  expect(toast.success).toHaveBeenCalledOnce()
})

it('retries automatic failures with backoff and preserves the last known update', async () => {
  const updater = createAppUpdater()
  vi.mocked(commands.checkAppUpdate).mockResolvedValueOnce(release()).mockRejectedValue(new Error('offline'))
  stop = updater.start()
  await updater.check()
  await vi.advanceTimersByTimeAsync(6 * hour)
  expect(commands.checkAppUpdate).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(5 * 60_000 - 1)
  expect(commands.checkAppUpdate).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1)
  expect(commands.checkAppUpdate).toHaveBeenCalledTimes(3)
  expect(toast.error).not.toHaveBeenCalled()
  await updater.check()
  expect(toast.error).toHaveBeenCalledOnce()
  expect(updater.badge()).toBe('1.2.0')
  expect(updater.snapshot().checkError).toBeTruthy()
})

it('shares a background request with a manual install and requires confirmation for a changed release', async () => {
  const updater = createAppUpdater()
  let resolve!: (update: ReturnType<typeof release>) => void
  const newer = release('1.2.1')
  vi.mocked(commands.checkAppUpdate)
    .mockResolvedValueOnce(release())
    .mockReturnValueOnce(
      new Promise((r) => {
        resolve = r
      })
    )
    .mockResolvedValue(newer)
  stop = updater.start()
  await updater.check()
  await vi.advanceTimersByTimeAsync(6 * hour)
  const installing = updater.install()
  resolve(newer)
  await installing
  expect(commands.checkAppUpdate).toHaveBeenCalledTimes(2)
  expect(commands.installAppUpdate).not.toHaveBeenCalled()
  expect(updater.badge()).toBe('1.2.1')
  await Promise.all([updater.install(), updater.install()])
  expect(commands.installAppUpdate).toHaveBeenCalledOnce()
  expect(updater.snapshot().updateStatus).toBe('installed')
  expect(updater.badge()).toBeUndefined()
  await vi.advanceTimersByTimeAsync(7 * hour)
  expect(commands.checkAppUpdate).toHaveBeenCalledTimes(2)
})

it('keeps late preview results out of the stable cache and installs only after preview revalidation', async () => {
  const preview = createAppUpdater('preview')
  const stable = createAppUpdater('stable')
  const metadata = { version: '1.3.0-rc.1', body: 'Preview notes', date: null }
  let finish!: (value: typeof metadata) => void
  vi.mocked(commands.checkAppUpdate)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    .mockResolvedValueOnce(release())
    .mockResolvedValue(metadata)
  const pending = preview.check()
  await stable.check()
  finish(metadata)
  await pending
  expect(createAppUpdater('stable').badge()).toBe('1.2.0')
  expect(createAppUpdater('preview').badge()).toBe('1.3.0-rc.1')
  expect(commands.installAppUpdate).not.toHaveBeenCalled()
  await preview.install()
  expect(commands.installAppUpdate).toHaveBeenCalledWith('preview', metadata.version, expect.anything())
  expect(commands.installAppUpdate).toHaveBeenCalledOnce()
})

it('only prefetches when enabled and cancels background work on opt-out', async () => {
  const updater = createAppUpdater()
  stop = updater.start(true)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(commands.checkAppUpdate).toHaveBeenCalledWith('preview', true)
  stop()
  expect(commands.cancelAppUpdate).toHaveBeenCalledWith(true)
  await updater.check()
  expect(commands.checkAppUpdate).toHaveBeenLastCalledWith('preview', false)
  expect(commands.installAppUpdate).not.toHaveBeenCalled()
})

it('returns to available after cancellation and ignores late progress', async () => {
  const updater = createAppUpdater()
  vi.mocked(commands.checkAppUpdate).mockResolvedValue(release())
  await updater.check()
  let finish!: () => void
  vi.mocked(commands.installAppUpdate).mockImplementationOnce(async (_, __, progress) => {
    progress.onmessage({ status: 'downloading', bytes: 45, total: 100 })
    await new Promise<void>((resolve) => {
      finish = resolve
    })
    return { status: 'cancelled' }
  })
  const request = updater.install()
  expect(updater.snapshot()).toMatchObject({ updateStatus: 'downloading', downloadedBytes: 45, totalBytes: 100 })
  await updater.cancel()
  expect(commands.cancelAppUpdate).toHaveBeenCalledWith(false)
  finish()
  await request
  vi.mocked(commands.installAppUpdate).mock.calls[0][2].onmessage({ status: 'installing' })
  expect(updater.snapshot()).toMatchObject({ updateStatus: 'available', downloadedBytes: 0, totalBytes: null })
  expect(toast.error).not.toHaveBeenCalled()
})

it('requires a new confirmation when Rust reports an updated release', async () => {
  const updater = createAppUpdater()
  vi.mocked(commands.checkAppUpdate).mockResolvedValue(release())
  await updater.check()
  vi.mocked(commands.installAppUpdate).mockResolvedValueOnce({ status: 'changed', release: release('1.2.1') })
  await updater.install()
  expect(updater.snapshot().updateStatus).toBe('available')
  expect(createAppUpdater().badge()).toBe('1.2.1')
  expect(commands.installAppUpdate).toHaveBeenCalledOnce()
  expect(toast.info).toHaveBeenCalledOnce()
})

it('restarts the app after an update has been installed', async () => {
  const updater = createAppUpdater()
  vi.mocked(commands.checkAppUpdate).mockResolvedValue(release())
  await updater.check()
  await updater.install()

  await updater.restart()

  expect(commands.restartApp).toHaveBeenCalledOnce()
})

it('prevents cancellation during installation and permits retry after an error', async () => {
  const updater = createAppUpdater()
  vi.mocked(commands.checkAppUpdate).mockResolvedValue(release())
  await updater.check()
  vi.mocked(commands.installAppUpdate).mockImplementationOnce(async (_, __, progress) => {
    progress.onmessage({ status: 'installing' })
    await updater.cancel()
    throw new Error('permission denied')
  })
  const request = updater.install()
  expect(updater.snapshot().updateStatus).toBe('installing')
  await request
  expect(commands.cancelAppUpdate).not.toHaveBeenCalled()
  expect(updater.snapshot().updateStatus).toBe('available')
  expect(toast.error).toHaveBeenCalledOnce()
  await updater.install()
  expect(updater.snapshot().updateStatus).toBe('installed')
})

it('does not persist a negative result or let it delay the next startup check', async () => {
  const updater = createAppUpdater()
  await updater.check()
  expect(updater.snapshot().updateStatus).toBe('latest')
  vi.mocked(commands.checkAppUpdate).mockRejectedValue(new Error('offline'))
  const nextRun = createAppUpdater()
  stop = nextRun.start()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(commands.checkAppUpdate).toHaveBeenCalledTimes(2)
  expect(nextRun.snapshot().updateStatus).toBe('error')
  expect(createAppUpdater().snapshot().updateStatus).toBe('idle')
})

it('rechecks an available version for prefetch when enabled or returning to a channel', async () => {
  vi.mocked(commands.checkAppUpdate).mockResolvedValue(release())
  const updater = createAppUpdater()
  await updater.check()
  for (const expected of [2, 3]) {
    stop = updater.start(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(commands.checkAppUpdate).toHaveBeenCalledTimes(expected)
    expect(commands.checkAppUpdate).toHaveBeenLastCalledWith('preview', true)
    stop()
  }
  expect(commands.installAppUpdate).not.toHaveBeenCalled()
})
