import { lazy, Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileDiff } from 'lucide-react'
import { envComparison } from '@/features/stacks/model/env-vars'
import { LoadingState } from '@/shared/components/loading-state'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import type { StackDetail, StackEnvVar } from '@/types/app-bindings'

const StackDiff = lazy(() => import('@/features/stacks/ui/stack-diff'))

export function StackChanges({
  detail,
  yaml,
  vars,
  dirty,
  tab,
  onClose,
}: {
  detail: StackDetail
  yaml: string
  vars: StackEnvVar[]
  dirty: { compose: boolean; env: boolean }
  tab: string
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [file, setFile] = useState<'compose' | 'env'>(
    (tab === 'env' && dirty.env) || !dirty.compose ? 'env' : 'compose'
  )
  const diff =
    file === 'compose'
      ? { original: detail.compose_yaml, modified: yaml }
      : envComparison(detail.env_vars, vars, t('ui.stacks.valueChanged'))
  return (
    <StandardDialog
      open
      onOpenChange={onClose}
      title={t('ui.stacks.compare')}
      icon={FileDiff}
      widthClassName="w-[min(1140px,94vw)]"
      heightClassName="h-[min(80vh,680px)]"
      bodyClassName="flex flex-col overflow-hidden"
    >
      <div className="mb-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-xs text-muted-foreground">
        <span>{t('ui.stacks.savedVersion')}</span>
        {dirty.compose && dirty.env ? (
          <ButtonGroup aria-label={t('ui.stacks.compare')}>
            {(['compose', 'env'] as const).map((key) => (
              <Button
                key={key}
                size="sm"
                className="font-mono aria-pressed:bg-muted aria-pressed:text-foreground dark:aria-pressed:bg-input/60"
                variant="outline"
                aria-pressed={file === key}
                onClick={() => setFile(key)}
              >
                {key === 'compose' ? detail.summary.compose_file : '.env'}
              </Button>
            ))}
          </ButtonGroup>
        ) : (
          <span className="font-mono">{file === 'compose' ? detail.summary.compose_file : '.env'}</span>
        )}
        <span className="text-right">{t('ui.stacks.draftVersion')}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden rounded-lg border">
        <Suspense fallback={<LoadingState />}>
          <StackDiff key={file} language={file === 'compose' ? 'yaml' : 'ini'} {...diff} />
        </Suspense>
      </div>
    </StandardDialog>
  )
}
