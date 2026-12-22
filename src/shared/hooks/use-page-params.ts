import { useMemo } from 'react'
import { useLocation, useRouter } from 'wouter'

export function usePageParams() {
  const router = useRouter()
  // URLSearchParams must receive the raw search string. useSearch decodes literal %xx first.
  const search = router.searchHook(router)
  return useMemo(() => new URLSearchParams(search), [search])
}

export function usePageParam(key: string) {
  const [location, navigate] = useLocation()
  const params = usePageParams()
  const setValue = (value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    navigate(location + (next.size ? '?' + next : ''), { replace: true })
  }
  return [params.get(key) ?? '', setValue] as const
}
