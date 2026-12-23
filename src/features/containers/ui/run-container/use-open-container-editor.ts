import { useLocation } from 'wouter'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { containerEditorPath, type ContainerEditor } from '@/shared/lib/app-router'

export function useOpenContainerEditor(envId: string, capture?: (filters: URLSearchParams) => void) {
  const [path, navigate] = useLocation()
  const params = usePageParams()
  return (editor: ContainerEditor, image?: string) => {
    const filters = new URLSearchParams(params)
    capture?.(filters)
    const query = new URLSearchParams({ from: path + (filters.size ? '?' + filters : '') })
    if (image) query.set('image', image)
    navigate(containerEditorPath(envId, editor) + '?' + query)
  }
}
