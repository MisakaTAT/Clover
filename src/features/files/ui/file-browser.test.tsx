import { getTasks, discardTasks } from '@/features/tasks/model/tasks'
import { AppRouter } from '@/shared/components/app-router'
import { open, save } from '@tauri-apps/plugin-dialog'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import { commands, type FileEntry } from '@/types/app-bindings'
import { createQueryClient } from '@/shared/api/query-client'
import { FileBrowser } from '@/features/files/ui/file-browser'

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }))
vi.mock('@/shared/components/code-viewer', () => ({
  CodeViewer: ({ value, onChange, language }: { value: string; onChange: (v: string) => void; language: string }) => (
    <button data-language={language} onClick={() => onChange(value === 'edited' ? 'second edit' : 'edited')}>
      {value}
    </button>
  ),
}))
vi.mock('@/shared/components/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

function entry(path: string, kind: FileEntry['kind'] = 'file'): FileEntry {
  return { path, name: path.split('/').pop()!, kind, size: 12, mode: '0644', modified_at: null, link_target: null }
}
const cleanup: Array<() => void> = []
afterEach(() => {
  cleanup.splice(0).forEach((fn) => fn())
  discardTasks('dev')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function mount(volume = false) {
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const el = document.createElement('div')
  document.body.append(el)
  const root = createRoot(el)
  const client = createQueryClient()
  cleanup.push(() => {
    act(() => root.unmount())
    client.clear()
    el.remove()
  })
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <AppRouter>
          <FileBrowser envId="dev" target="one" volume={volume} />
        </AppRouter>
      </QueryClientProvider>
    )
  )
  async function click(label: string) {
    const find = () => Array.from(el.querySelectorAll('button')).find((b) => b.textContent === label)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
    })
    expect(find(), label).toBeDefined()
    await act(async () => find()!.click())
  }
  return { el, click }
}

it('navigates to a folder, edits a text file and saves with Ctrl+S', async () => {
  const list = vi
    .spyOn(commands, 'listContainerFiles')
    .mockImplementation(async (_, __, path) => (path === '/' ? [entry('/etc', 'directory')] : [entry('/etc/app.yml')]))
  const read = vi
    .spyOn(commands, 'readContainerFile')
    .mockResolvedValue({ path: '/etc/app.yml', content: 'original', size: 8, is_binary: false, truncated: false })
  const write = vi.spyOn(commands, 'writeContainerFile').mockResolvedValue(null)
  const { el, click } = await mount()
  await click('etc')
  expect(list).toHaveBeenCalledWith('dev', 'one', '/etc')
  await click('app.yml')
  expect(read).toHaveBeenCalledWith('dev', 'one', '/etc/app.yml')
  expect(el.querySelector('[data-language=yaml]')).toBeTruthy()
  await click('original')
  const toggle = async (label: string) =>
    act(async () => el.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]')!.click())
  await toggle(i18n.t('ui.files.expandEditor'))
  expect(el.querySelector('table')?.closest('[hidden]')).toBeTruthy()
  expect(el.querySelector('[data-language]')?.textContent).toBe('edited')
  await toggle(i18n.t('ui.files.showList'))
  expect(el.querySelector('table')?.closest('[hidden]')).toBeNull()
  expect(el.textContent).toContain(i18n.t('ui.files.dirty'))
  await act(async () => {
    el.querySelector('[data-language]')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true })
    )
  })
  expect(write).toHaveBeenCalledWith('dev', 'one', { path: '/etc/app.yml', content: 'edited' })
  expect(el.textContent).not.toContain(i18n.t('ui.files.dirty'))
})

it('keeps subsequent edits local while saving the latest draft', async () => {
  const file = { ...entry('/app.txt'), modified_at: '2026-01-01' }
  vi.spyOn(commands, 'listContainerFiles').mockResolvedValue([file])
  vi.spyOn(commands, 'readContainerFile').mockResolvedValue({
    path: file.path,
    content: 'original',
    size: 8,
    is_binary: false,
    truncated: false,
  })
  const write = vi.spyOn(commands, 'writeContainerFile').mockResolvedValue(null)
  const format = vi.spyOn(Date.prototype, 'toLocaleString')
  const { click } = await mount()
  await click(file.name)
  await click('original')
  expect(format).toHaveBeenCalled()
  format.mockClear()
  await click('edited')
  expect(format).not.toHaveBeenCalled()
  await click(i18n.t('ui.common.save'))
  expect(write).toHaveBeenCalledWith('dev', 'one', { path: file.path, content: 'second edit' })
})

it.each([true, false])('keeps binary or truncated volume files download-only (binary=%s)', async (binary) => {
  vi.spyOn(commands, 'listVolumeFiles').mockResolvedValue([entry('/data.bin')])
  vi.spyOn(commands, 'readVolumeFile').mockResolvedValue({
    path: '/data.bin',
    content: '',
    size: 3000000,
    is_binary: binary,
    truncated: !binary,
  })
  vi.mocked(save).mockResolvedValueOnce('/tmp/data.bin')
  const download = vi.spyOn(commands, 'downloadVolumeFile').mockResolvedValue({ file_name: 'data.bin', size: 3000000 })
  const { el, click } = await mount(true)
  await click('data.bin')
  expect(el.textContent).toContain(i18n.t(binary ? 'ui.files.binary' : 'ui.files.large'))
  expect(el.querySelector('[data-language]')).toBeNull()
  await click(i18n.t('ui.files.download'))
  expect(save).toHaveBeenCalledWith({ defaultPath: 'data.bin' })
  expect(download).toHaveBeenCalledWith('dev', 'one', '/data.bin', '/tmp/data.bin', expect.anything())
  expect(getTasks()[0]).toMatchObject({
    kind: 'transfer',
    state: 'completed',
    destination: '/tmp/data.bin',
    bytes: 3000000,
  })
})

it.each([true, false])('confirms before replacing an edited volume file (save=%s)', async (persist) => {
  vi.spyOn(commands, 'listVolumeFiles').mockResolvedValue([entry('/a.txt'), entry('/b.txt')])
  const read = vi.spyOn(commands, 'readVolumeFile').mockImplementation(async (_env, _target, path) => ({
    path,
    content: path,
    size: 1,
    is_binary: false,
    truncated: false,
  }))
  const write = vi.spyOn(commands, 'writeVolumeFile').mockResolvedValue(null)
  const { click, el } = await mount(true)
  await click('a.txt')
  await click('/a.txt')
  await click('b.txt')
  expect(read).toHaveBeenCalledTimes(1)
  const label = i18n.t(persist ? 'ui.common.saveAndLeave' : 'ui.common.discard')
  const action = [...document.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button')].find(
    (b) => b.textContent === label
  )
  await act(async () => action!.click())
  expect(write).toHaveBeenCalledTimes(persist ? 1 : 0)
  expect(read).toHaveBeenCalledTimes(2)
  expect(el.querySelector('[data-language]')?.textContent).toBe('/b.txt')
  expect(document.querySelector('[role=alertdialog]')).toBeNull()
})

it('protects an edited file when closing the editor and allows saving before closing', async () => {
  vi.spyOn(commands, 'listContainerFiles').mockResolvedValue([entry('/settings.json')])
  const read = vi
    .spyOn(commands, 'readContainerFile')
    .mockResolvedValue({ path: '/settings.json', content: 'initial', size: 7, is_binary: false, truncated: false })
  const write = vi.spyOn(commands, 'writeContainerFile').mockResolvedValue(null)
  const { el, click } = await mount()
  await click('settings.json')
  await click('initial')
  await click('settings.json')
  expect(read).toHaveBeenCalledTimes(1)
  expect(el.querySelector('[data-language]')?.textContent).toBe('edited')
  await act(async () =>
    el.querySelector<HTMLButtonElement>('button[aria-label="' + i18n.t('ui.common.close') + '"]')!.click()
  )
  const saveAndClose = [...document.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button')].find(
    (b) => b.textContent === i18n.t('ui.common.saveAndLeave')
  )!
  await act(async () => saveAndClose.click())
  expect(write).toHaveBeenCalledWith('dev', 'one', { path: '/settings.json', content: 'edited' })
  expect(el.querySelector('[data-language]')).toBeNull()
})

it('shows the archive and target before restoring, closes stale files and refreshes the root', async () => {
  const list = vi.spyOn(commands, 'listVolumeFiles').mockResolvedValue([entry('/file.txt')])
  vi.spyOn(commands, 'readVolumeFile').mockResolvedValue({
    path: '/file.txt',
    content: 'old',
    size: 3,
    is_binary: false,
    truncated: false,
  })
  const restore = vi.spyOn(commands, 'restoreVolumeArchive').mockResolvedValue(null)
  vi.mocked(open).mockResolvedValueOnce('/tmp/snapshot.tar.gz')
  const { el, click } = await mount(true)
  await click('file.txt')
  await click(i18n.t('ui.files.restore'))
  const dialog = document.querySelector('[role=alertdialog]')!
  expect(dialog.textContent).toContain('snapshot.tar.gz')
  expect(dialog.textContent).toContain('one')
  expect(restore).not.toHaveBeenCalled()
  const confirm = Array.from(dialog.querySelectorAll('button')).find(
    (b) => b.textContent === i18n.t('ui.files.restore')
  )!
  await act(async () => confirm.click())
  expect(restore).toHaveBeenCalledWith('dev', 'one', '/tmp/snapshot.tar.gz', expect.anything())
  expect(list).toHaveBeenCalledTimes(2)
  expect(el.querySelector('[data-language]')).toBeNull()
})
