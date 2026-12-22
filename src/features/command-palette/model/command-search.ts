import type { Command } from '@/features/command-palette/model/command'

type Group = { kind: Command['kind'] | 'recent' | 'matches'; items: Command[] }

function score(command: Command, query: string) {
  const title = command.title.toLowerCase()
  if (title === query) return 0
  const aliases = command.aliases?.map((alias) => alias.toLowerCase()) ?? []
  if (aliases.includes(query)) return 1
  if (title.startsWith(query) || aliases.some((alias) => alias.startsWith(query))) return 2
  if (title.includes(query)) return 3
  const keywords = [command.keywords.toLowerCase(), ...aliases].join(' ')
  if (keywords.split(' ').includes(query)) return 4
  if (keywords.includes(query)) return 5
  const text = title + ' ' + keywords
  return query.split(/\s+/).every((word) => text.includes(word)) ? 6 : -1
}

export function commandGroups(commands: Command[], search: string, recent: string[]): Group[] {
  const query = search.trim().toLowerCase()
  if (query) {
    const items = commands
      .map((item) => ({ item, rank: score(item, query) }))
      .filter(({ rank }) => rank >= 0)
      .sort((a, b) => a.rank - b.rank)
      .map(({ item }) => item)
    return items.length ? [{ kind: 'matches', items }] : []
  }

  const byId = new Map(commands.map((command) => [command.id, command]))
  const groups: Group[] = [{ kind: 'recent', items: recent.flatMap((id) => byId.get(id) ?? []) }]
  for (const kind of ['environment', 'action', 'navigation'] as const) {
    const items = commands.filter((command) => command.kind === kind && !recent.includes(command.id))
    groups.push({ kind, items })
  }
  return groups.filter(({ items }) => items.length)
}
