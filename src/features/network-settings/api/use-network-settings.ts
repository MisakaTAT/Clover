import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { commands, type NetworkSettings, type ProxyPasswords, type TestProxyInput } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'

export function useNetworkSettings() {
  const client = useQueryClient()
  const queryKey = qk.networkSettings()
  const query = useQuery({ queryKey, queryFn: () => commands.getNetworkSettings() })
  const update = useInvalidatingMutation({
    mutationFn: ({ settings, passwords }: ProxyInput) => commands.updateNetworkSettings(settings, passwords),
    gcTime: 0,
    onSuccess: (saved) => {
      client.setQueryData(queryKey, saved)
    },
  })
  const test = useInvalidatingMutation({
    mutationFn: (input: TestProxyInput) => commands.testNetworkProxy(input),
    gcTime: 0,
  })
  return { query, update, test }
}

interface ProxyInput {
  settings: NetworkSettings
  passwords: ProxyPasswords
}
