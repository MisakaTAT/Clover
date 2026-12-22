import { useQuery } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'
import { commands } from '@/types/app-bindings'

export function useGitRepositories() {
  return useQuery({ queryKey: qk.gitRepositories(), queryFn: () => commands.listGitRepositories() })
}
