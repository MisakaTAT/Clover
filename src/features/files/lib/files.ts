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

export type FileSortKey = 'name' | 'size' | 'modified'
export type FileSortDirection = 'asc' | 'desc'
export interface FileSort {
  key: FileSortKey
  direction: FileSortDirection
}

function compareByName(a: FileEntry, b: FileEntry) {
  return a.name.localeCompare(b.name, undefined, { numeric: true })
}

export function visibleEntries(
  entries: FileEntry[],
  search: string,
  sort: FileSort = { key: 'name', direction: 'asc' }
) {
  const needle = search.trim().toLowerCase()
  const factor = sort.direction === 'asc' ? 1 : -1
  return entries
    .filter((entry) => entry.name.toLowerCase().includes(needle))
    .sort((a, b) => {
      const folderOrder = Number(b.kind === 'directory') - Number(a.kind === 'directory')
      if (folderOrder !== 0) return folderOrder
      if (sort.key === 'size') {
        const diff = (a.size - b.size) * factor
        return diff !== 0 ? diff : compareByName(a, b)
      }
      if (sort.key === 'modified') {
        const aTime = a.modified_at ? Date.parse(a.modified_at) : Number.NaN
        const bTime = b.modified_at ? Date.parse(b.modified_at) : Number.NaN
        const aMissing = Number.isNaN(aTime)
        const bMissing = Number.isNaN(bTime)
        if (aMissing !== bMissing) return aMissing ? 1 : -1
        if (!aMissing && aTime !== bTime) return (aTime - bTime) * factor
        return compareByName(a, b)
      }
      return compareByName(a, b) * factor
    })
}
