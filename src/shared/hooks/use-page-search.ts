import { usePageParam } from '@/shared/hooks/use-page-params'

export function usePageSearch() {
  return usePageParam('q')
}
