import { useQuery } from '@tanstack/react-query'
import { commands } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'

export function useRegistries() {
  return useQuery({ queryKey: qk.registries(), queryFn: () => commands.listRegistries() })
}
