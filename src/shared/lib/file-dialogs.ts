import { open, save } from '@tauri-apps/plugin-dialog'
import { commands } from '@/types/app-bindings'

interface PickerOptions {
  title?: string
  defaultPath?: string
  filters?: { name: string; extensions: string[] }[]
}

export function pickFile(options: PickerOptions = {}) {
  return open({ ...options, directory: false, multiple: false })
}

export function pickDirectory(options: PickerOptions = {}) {
  return open({ ...options, directory: true, multiple: false })
}

export async function saveTextFile(defaultName: string, content: string): Promise<boolean> {
  const html = defaultName.toLowerCase().endsWith('.html')
  const path = await save({
    defaultPath: defaultName,
    filters: [
      {
        name: html ? 'HTML' : 'Text',
        extensions: [html ? 'html' : defaultName.toLowerCase().endsWith('.log') ? 'log' : 'txt'],
      },
    ],
  })
  if (!path) return false
  await commands.saveTextFile(path, content)
  return true
}

export function pickDownloadPath(defaultName: string) {
  return save({ defaultPath: defaultName })
}
