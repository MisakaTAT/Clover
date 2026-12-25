import { useIsLightMode } from '@/app/theme'
import { LoadingState } from '@/shared/components/loading-state'
import { resolveMonoFontFamily } from '@/shared/lib/mono-font'
import { lazy, Suspense, type ComponentProps } from 'react'

/** Monaco 只在查看 inspect / compose 时用得上，延迟加载避免进首屏 chunk */
const MonacoEditor = lazy(() => import('@/shared/components/monaco-editor'))

type CodeViewerProps = ComponentProps<typeof MonacoEditor>

export function CodeViewer({ options, ...props }: CodeViewerProps) {
  const light = useIsLightMode()
  return (
    <Suspense fallback={<LoadingState />}>
      <MonacoEditor
        loading={<LoadingState />}
        theme={light ? 'vs' : 'vs-dark'}
        options={{
          automaticLayout: true,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          fontFamily: resolveMonoFontFamily(),
          fontSize: 13,
          ...options,
        }}
        {...props}
      />
    </Suspense>
  )
}
