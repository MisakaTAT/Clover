import type { FileEntry } from '@/types/app-bindings'

export function breadcrumbs(path: string) {
  const parts = [{ name: '/', path: '/' }]
  let current = ''
  for (const name of path.split('/')) {
    if (!name || name === '.') continue
    current += '/' + name
    parts.push({ name, path: current })
  }
  return parts
}

export function validName(name: string) {
  return !!name && name !== '.' && name !== '..' && !name.includes('/') && !name.includes('\\') && !name.includes('\0')
}

const languages: Record<string, string> = {
  yaml: 'yaml',
  yml: 'yaml',
  json: 'json',
  toml: 'toml',
  ini: 'ini',
  conf: 'ini',
  cfg: 'ini',
  env: 'ini',
  sh: 'shell',
  bash: 'shell',
  js: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  md: 'markdown',
  xml: 'xml',
  html: 'html',
  css: 'css',
  sql: 'sql',
  dockerfile: 'dockerfile',
}

export function fileLanguage(path: string) {
  const name = path.toLowerCase().split('/').pop()!
  if (name.startsWith('dockerfile.')) return 'dockerfile'
  if (name.startsWith('.env.')) return 'ini'
  const ext = name.split('.').pop()!
  return Object.prototype.hasOwnProperty.call(languages, ext) ? languages[ext] : 'plaintext'
}

export function visibleEntries(entries: FileEntry[], search: string) {
  const needle = search.trim().toLowerCase()
  return entries
    .filter((entry) => entry.name.toLowerCase().includes(needle))
    .sort(
      (a, b) =>
        Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
        a.name.localeCompare(b.name, undefined, { numeric: true })
    )
}
