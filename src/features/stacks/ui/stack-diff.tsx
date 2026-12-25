import '@/shared/lib/monaco'
import { DiffEditor } from '@monaco-editor/react'
import { useIsLightMode } from '@/app/theme'
import { LoadingState } from '@/shared/components/loading-state'
import { resolveMonoFontFamily } from '@/shared/lib/mono-font'

export default function StackDiff({
  original,
  modified,
  language,
}: {
  original: string
  modified: string
  language: string
}) {
  const light = useIsLightMode()
  return (
    <DiffEditor
      original={original}
      modified={modified}
      language={language}
      theme={light ? 'vs' : 'vs-dark'}
      loading={<LoadingState />}
      options={{
        readOnly: true,
        originalEditable: false,
        automaticLayout: true,
        minimap: { enabled: false },
        renderOverviewRuler: false,
        renderSideBySide: true,
        renderSideBySideInlineBreakpoint: 720,
        ignoreTrimWhitespace: false,
        scrollBeyondLastLine: false,
        fontFamily: resolveMonoFontFamily(),
        fontSize: 13,
        padding: { top: 10 },
        wordWrap: 'on',
      }}
    />
  )
}
