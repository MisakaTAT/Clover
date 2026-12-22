const storageKey = 'clover.recentCommands'
const limit = 5

export function recentCommands(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string').slice(0, limit) : []
  } catch {
    return []
  }
}

export function rememberCommand(id: string) {
  const ids = [id, ...recentCommands().filter((previous) => previous !== id)]
  try {
    localStorage.setItem(storageKey, JSON.stringify(ids.slice(0, limit)))
  } catch {
    // Navigation must still work when local storage is unavailable.
  }
}
