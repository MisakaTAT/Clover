import { useCopyState } from '@/shared/lib/clipboard'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OnMount } from '@monaco-editor/react'
import { Check, Copy, FoldVertical, Search, UnfoldVertical, WrapText } from 'lucide-react'
import { CodeViewer } from '@/shared/components/code-viewer'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'

export function ContainerInspect({ json }: { json: string }) {
  const { t } = useTranslation()
  const [editor, setEditor] = useState<Parameters<OnMount>[0]>()
  const { copied, copy } = useCopyState()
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
          <Button
            variant="outline"
            size="icon-sm"
            className="aria-pressed:bg-muted aria-pressed:text-primary dark:aria-pressed:bg-input/60"
            aria-pressed={wrap}
            title={t('ui.workbench.wrap')}
            aria-label={t('ui.workbench.wrap')}
            onClick={() => setWrap(!wrap)}
          >
            <WrapText />
          </Button>
        </ButtonGroup>
        <Button className="ml-auto" variant="outline" size="sm" onClick={() => void copy(json)}>
          {copied ? <Check /> : <Copy />}
          {t('ui.common.copyJson')}
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        <CodeViewer
          language="json"
          value={json}
          onMount={(instance) => setEditor(instance)}
          options={{
            readOnly: true,
            wordWrap: wrap ? 'on' : 'off',
            showFoldingControls: 'always',
            padding: { top: 10 },
          }}
        />
      </div>
    </div>
  )
}
