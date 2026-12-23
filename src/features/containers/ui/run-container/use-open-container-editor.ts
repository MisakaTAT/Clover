import { useLocation } from 'wouter'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { containerEditorPath, type ContainerEditor } from '@/shared/lib/app-router'

export function useOpenContainerEditor(envId: string) {
  const [path, navigate] = useLocation()
  const params = usePageParams()
  return (editor: ContainerEditor, image?: string) => {
    const query = new URLSearchParams({ from: path + (params.size ? '?' + params : '') })
    if (image) query.set('image', image)
    navigate(containerEditorPath(envId, editor) + '?' + query)
  }
}
