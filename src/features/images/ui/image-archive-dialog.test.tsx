import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, expect, vi } from 'vitest'
import { open } from '@tauri-apps/plugin-dialog'
import ImageArchiveDialog from '@/features/images/ui/image-archive-dialog'
import '@/app/i18n'

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }))

it('retains the target image on retry and submits the selected archive or directory', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const root = createRoot(document.createElement('div'))
  const start = vi.fn()
  const request = {
    kind: 'export',
    image: 'web:latest',
    image_id: 'abc',
    file_name: 'web.tar',
    directory: '/old',
  } as const
  const pickAndSubmit = async (path: string) => {
    vi.mocked(open).mockResolvedValue(path)
    const form = document.querySelector<HTMLFormElement>('[role=dialog] form')!
    await act(async () => form.querySelector<HTMLButtonElement>('button')!.click())
    await act(async () => form.requestSubmit())
  }
  try {
    await act(async () =>
      root.render(<ImageArchiveDialog key="export" initial={request} start={start} onOpenChange={vi.fn()} />)
    )
    await pickAndSubmit('/new')
    expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ defaultPath: '/old', directory: true }))
    expect(start.mock.calls[0][0]).toEqual({ ...request, directory: '/new' })
    await act(async () =>
      root.render(
        <ImageArchiveDialog key="import" initial={{ kind: 'import', path: '' }} start={start} onOpenChange={vi.fn()} />
      )
    )
    await pickAndSubmit('/web.tar.gz')
    expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ directory: false, filters: expect.any(Array) }))
    expect(start.mock.calls[1][0]).toEqual({ kind: 'import', path: '/web.tar.gz' })
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})
