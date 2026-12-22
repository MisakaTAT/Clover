import { afterEach, expect, it, vi } from 'vitest'
import { open, save } from '@tauri-apps/plugin-dialog'
import { commands } from '@/types/app-bindings'
import { pickFile, pickDirectory, saveTextFile } from '@/shared/lib/file-dialogs'

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }))
afterEach(() => vi.restoreAllMocks())

it('selects one native file or directory', async () => {
  vi.mocked(open).mockResolvedValueOnce('/tmp/file').mockResolvedValueOnce(null)
  expect(await pickFile()).toBe('/tmp/file')
  expect(await pickDirectory()).toBeNull()
  expect(vi.mocked(open).mock.calls).toEqual([
    [{ directory: false, multiple: false }],
    [{ directory: true, multiple: false }],
  ])
})

it('saves only after a native path is confirmed', async () => {
  vi.mocked(save).mockResolvedValueOnce(null).mockResolvedValueOnce('/tmp/test.html')
  const write = vi.spyOn(commands, 'saveTextFile').mockResolvedValue(null)
  expect(await saveTextFile('test.html', 'abc')).toBe(false)
  expect(await saveTextFile('test.html', 'abc')).toBe(true)
  expect(write).toHaveBeenCalledExactlyOnceWith('/tmp/test.html', 'abc')
})
