import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OnMount } from '@monaco-editor/react'
import { Check, Copy, FoldVertical, Search, UnfoldVertical, WrapText } from 'lucide-react'
import { useIsLightMode } from '@/app/theme'
import { CodeViewer } from '@/shared/components/code-viewer'
import { toastAppError } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'

export function ContainerInspect({ json }: { json: string }) {
  const { t } = useTranslation()
  const light = useIsLightMode()
  const [editor, setEditor] = useState<Parameters<OnMount>[0]>()
  const [copied, setCopied] = useState(false)
  const [wrap, setWrap] = useState(true)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <ButtonGroup aria-label={t('ui.workbench.inspect')}>
          {(
            [
              ['actions.find', Search, t('ui.common.search')],
              ['editor.foldAll', FoldVertical, t('ui.workbench.foldAll')],
              ['editor.unfoldAll', UnfoldVertical, t('ui.workbench.unfoldAll')],
            ] as const
          ).map(([id, Icon, label]) => (
            <Button
              key={id}
              variant="outline"
              size="icon-sm"
              title={label}
              aria-label={label}
              disabled={!editor}
              onClick={() => {
                editor?.focus()
                void editor?.getAction(id)?.run()
              }}
            >
              <Icon />
            </Button>
          ))}
        </ButtonGroup>
        <Button
          variant={wrap ? 'secondary' : 'ghost'}
          size="icon-sm"
          aria-pressed={wrap}
          title={t('ui.workbench.wrap')}
          aria-label={t('ui.workbench.wrap')}
          onClick={() => setWrap(!wrap)}
        >
          <WrapText />
        </Button>
        <Button
          className="ml-auto"
          variant="outline"
          size="sm"
          onBlur={() => setCopied(false)}
          onClick={() =>
            void navigator.clipboard
              .writeText(json)
              .then(() => setCopied(true))
              .catch((error) => toastAppError(error))
          }
        >
          {copied ? <Check /> : <Copy />}
          {t('ui.common.copyJson')}
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        <CodeViewer
          language="json"
          value={json}
          theme={light ? 'vs' : 'vs-dark'}
          onMount={(instance) => setEditor(instance)}
          options={{
            readOnly: true,
            automaticLayout: true,
            wordWrap: wrap ? 'on' : 'off',
            scrollBeyondLastLine: false,
            minimap: { enabled: false },
            fontSize: 13,
            showFoldingControls: 'always',
            padding: { top: 10 },
          }}
        />
      </div>
    </div>
  )
}
