import { CheckCircle2, Circle, Loader2, XCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { useRunContainerFlow } from '@/features/containers/ui/run-container/use-run-container'
import { ImagePullProgressPanel } from '@/features/images/ui/image-pull-progress'
import { Card } from '@/shared/ui/card'

type Progress = NonNullable<ReturnType<typeof useRunContainerFlow>['progress']>

export function PullProgress({ progress, recreate }: { progress: Progress; recreate: boolean }) {
  const { t } = useTranslation()
  const { stage, request, error, pull, id } = progress
  const steps = [
    ...(!recreate
      ? [
          stage === 'pull'
            ? t('ui.run.pullImage')
            : stage === 'run'
              ? t('ui.run.imageReady')
              : t('ui.run.checkLocalImage'),
        ]
      : []),
    recreate ? t('ui.workbench.recreate') : t('ui.run.createStep'),
  ]
  const active = id ? steps.length : stage === 'run' ? steps.length - 1 : 0
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4" role="status">
      <Card className="border border-border px-4 ring-0">
        <p className="truncate font-mono text-sm">{request.params.image}</p>
        {steps.map((step, i) => (
          <div key={step} className="flex items-center gap-2 text-sm font-medium">
            {i < active ? (
              <CheckCircle2 className="size-4 text-success" />
            ) : i > active ? (
              <Circle className="size-4 text-muted-foreground" />
            ) : error ? (
              <XCircle className="size-4 text-destructive" />
            ) : (
              <Loader2 className="size-4 animate-spin text-primary" />
            )}
            {step}
          </div>
        ))}
      </Card>
      {stage === 'pull' && !error && <ImagePullProgressPanel showPercent progress={pull ?? null} />}
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm break-words whitespace-pre-wrap text-destructive"
        >
          {error}
        </p>
      )}
    </div>
  )
}
