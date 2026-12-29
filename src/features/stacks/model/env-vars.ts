import type { StackEnvVar, StackSummary } from '@/types/app-bindings'

export const DEFAULT_COMPOSE = `services:
  web:
    image: nginx:alpine
    ports:
      - "8080:80"
`

export const validStackName = (name: string) => /^[a-z0-9][a-z0-9_-]*$/.test(name)
export const defaultStackName = (key: string) =>
  key
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/^[-_]+/, '') || 'app'

export const statusLabels = {
  running: 'ui.stacks.running',
  partial: 'ui.stacks.partial',
  stopped: 'ui.stacks.stopped',
  empty: 'ui.stacks.empty',
  unknown: 'ui.stacks.unknown',
} as const
export const sourceLabels = {
  local: 'ui.stacks.local',
  discovered: 'ui.stacks.discovered',
  appstore: 'ui.stacks.appstore',
  git: 'ui.stacks.git',
} as const
export const statuses = ['running', 'partial', 'stopped'] as const
export const sources = ['local', 'discovered', 'appstore', 'git'] as const
export function filterStacks(stacks: StackSummary[], search: string, status: string, source: string) {
  const q = search.trim().toLowerCase()
  return stacks.filter((stack) => {
    const matchesStatus =
      status === 'all' ||
      (status === 'problem'
        ? stack.status === 'partial' || stack.status === 'unknown'
        : status === 'stopped'
          ? stack.status === 'stopped' || stack.status === 'empty'
          : stack.status === status)
    const matchesSource = source === 'all' || stack.source_type === source
    const matchesQuery =
      !q ||
      [stack.name, stack.working_dir, stack.compose_file, ...stack.ports].some((text) => text.toLowerCase().includes(q))
    return matchesStatus && matchesSource && matchesQuery
  })
}

function readValue(raw: string): string | null {
  const quote = raw[0]
  if (quote !== "'" && quote !== '"')
    return raw
      .replace(/\s+#.*$/, '')
      .trimEnd()
      .replace(/\$\$/g, '$')
  let value = ''
  for (let i = 1; i < raw.length; i++) {
    const c = raw[i]
    if (c === quote) {
      if (!/^\s*(#.*)?$/.test(raw.slice(i + 1))) return null
      return quote === '"' ? value.replace(/\$\$/g, '$') : value
    }
    if (c !== '\\') {
      value += c
      continue
    }
    const next = raw[++i]
    if (next === quote || (quote === '"' && next === '\\')) value += next
    else if (quote === '"' && next === 't') value += '\t'
    else if (quote === '"' && (next === 'n' || next === 'r')) return null
    else value += '\\' + next
  }
  return null
}

function validEntry({ key, value }: StackEnvVar, seen: Set<string>) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && !seen.has(key) && !/\p{Cc}/u.test(value.replace(/\t/g, ''))
}

type EnvResult = { vars: StackEnvVar[]; errorLine?: never } | { vars?: never; errorLine: number }

export function parseEnv(text: string, previous: StackEnvVar[] = []): EnvResult {
  const secrets = new Map(previous.map((v) => [v.key, v.secret]))
  const vars: StackEnvVar[] = []
  const seen = new Set<string>()
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim().replace(/^export\s+/, '')
    if (!line || line.startsWith('#')) continue
    const separator = line.indexOf('=')
    const key = line.slice(0, separator).trim()
    const value = readValue(line.slice(separator + 1).trim())
    if (separator < 1 || value === null) return { errorLine: index + 1 }
    const entry = { key, value, secret: secrets.get(key) ?? false }
    if (!validEntry(entry, seen)) return { errorLine: index + 1 }
    vars.push(entry)
    seen.add(key)
  }
  return { vars }
}

export function serializeEnv(vars: StackEnvVar[]): string {
  return vars
    .map(({ key, value }) => {
      const escaped = value.replace(/\$/g, '$$$$')
      return key + '=' + (!escaped || /[\s#'"\\`]/.test(escaped) ? JSON.stringify(escaped) : escaped)
    })
    .join('\n')
}

export type EnvDraft = { vars: StackEnvVar[]; raw?: string }
export function resolveEnv({ vars, raw }: EnvDraft): EnvResult {
  if (raw !== undefined) return parseEnv(raw, vars)
  const seen = new Set<string>()
  for (const [index, entry] of vars.entries()) {
    if (!validEntry(entry, seen)) return { errorLine: index + 1 }
    seen.add(entry.key)
  }
  return { vars }
}

// Never pass a protected value to either Monaco model, even when the flag changes.
export function envComparison(saved: StackEnvVar[], draft: StackEnvVar[], changed: string) {
  const protectedKeys = new Set([...saved, ...draft].filter((v) => v.secret).map((v) => v.key))
  const original = new Map(saved.map((v) => [v.key, v]))
  function masked(entries: StackEnvVar[], modified: boolean) {
    return serializeEnv(
      entries.map((entry) => {
        if (!protectedKeys.has(entry.key)) return entry
        const previous = original.get(entry.key)
        const updated = modified && previous && (previous.value !== entry.value || previous.secret !== entry.secret)
        return { ...entry, value: updated ? '•••• ' + changed : '••••' }
      })
    )
  }
  return { original: masked(saved, false), modified: masked(draft, true) }
}
