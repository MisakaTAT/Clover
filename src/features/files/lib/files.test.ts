import { expect, it } from 'vitest'
import type { FileEntry } from '@/types/app-bindings'
import { breadcrumbs, fileLanguage, validName, visibleEntries } from '@/features/files/lib/files'

it('builds absolute breadcrumb destinations and rejects unsafe components', () => {
  expect(breadcrumbs('/')).toEqual([{ name: '/', path: '/' }])
  expect(breadcrumbs('etc//./my dir/')).toEqual([
    { name: '/', path: '/' },
    { name: 'etc', path: '/etc' },
    { name: 'my dir', path: '/etc/my dir' },
  ])
  for (const name of ['..', '.', '', 'a/b', 'a\\b', 'a\0b']) expect(validName(name)).toBe(false)
})

it('assigns Monaco languages including dotfiles and Dockerfiles', () => {
  const cases = {
    'x.YML': 'yaml',
    'x.yaml': 'yaml',
    'a.json': 'json',
    'a.toml': 'toml',
    'a.ini': 'ini',
    'a.conf': 'ini',
    'a.cfg': 'ini',
    'go.sh': 'shell',
    'go.bash': 'shell',
    'a.js': 'javascript',
    'a.ts': 'typescript',
    'app.tsx': 'typescript',
    'README.md': 'markdown',
    'a.xml': 'xml',
    'a.html': 'html',
    'a.css': 'css',
    'a.sql': 'sql',
    '/src/.env': 'ini',
    '.env.dev': 'ini',
    Dockerfile: 'dockerfile',
    'Dockerfile.dev': 'dockerfile',
    misc: 'plaintext',
  }
  for (const [name, language] of Object.entries(cases)) expect(fileLanguage(name)).toBe(language)
})

it('filters without mutating the listing and sorts folders first', () => {
  const entries = [
    { name: 'a.txt', kind: 'file' },
    { name: 'z', kind: 'directory' },
    { name: 'b.TXT', kind: 'file' },
    { name: 'b', kind: 'directory' },
  ] as FileEntry[]
  expect(visibleEntries(entries, '').map((e) => e.name)).toEqual(['b', 'z', 'a.txt', 'b.TXT'])
  expect(visibleEntries(entries, ' tXt ').map((e) => e.name)).toEqual(['a.txt', 'b.TXT'])
  expect(entries[0].name).toBe('a.txt')
})
