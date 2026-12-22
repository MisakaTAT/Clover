import { Expandable } from '@/shared/components/expandable'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { ArrowRight, ChevronDown, FileText, RotateCcw, TriangleAlert } from 'lucide-react'
import { Button } from '@/shared/ui/button'
import { environmentPath } from '@/shared/lib/app-router'
import { commands, type ProblemContainer } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { cn } from '@/shared/lib/utils'

function isSevere(item: ProblemContainer) {
  return item.health_status === 'unhealthy' || item.state === 'dead'
}

export function ProblemList({ envId, items }: { envId: string; items: ProblemContainer[] }) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const [expanded, setExpanded] = useState(false)
  const [restartingId, setRestartingId] = useState<string | null>(null)
  const restart = useInvalidatingMutation({
    mutationFn: (id: string) => {
      setRestartingId(id)
      return commands.restartContainer(envId, id)
    },
    invalidate: [qk.containers(envId), qk.dashboard(envId), qk.topology(envId)],
    onSettled: () => setRestartingId(null),
  })

  if (!items.length) return null

  const hasSevere = items.some(isSevere)
  const previewNames = items
    .slice(0, 2)
    .map((c) => c.name || c.id.slice(0, 12))
    .join(', ')
  const extraCount = items.length > 2 ? items.length - 2 : 0

  return (
    <section
      role="status"
      className={cn(
        'motion-enter overflow-hidden rounded-xl border bg-card',
        hasSevere ? 'border-destructive/30' : 'border-amber-500/35'
      )}
    >
      <div className="flex items-center gap-2 px-4 py-2.5">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          <TriangleAlert
            aria-hidden
            className={cn('size-4 shrink-0', hasSevere ? 'text-destructive' : 'text-amber-600 dark:text-amber-400')}
          />
          <span className="shrink-0 text-sm font-medium text-foreground">{t('ui.dashboard.problems')}</span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{items.length}</span>
          {!expanded && (
            <span className="motion-enter hidden min-w-0 truncate text-xs text-muted-foreground sm:inline">
              · {previewNames}
              {extraCount > 0 ? ` +${extraCount}` : ''}
            </span>
          )}
        </button>

        <Button
          size="xs"
          variant="ghost"
          className="shrink-0 text-muted-foreground hover:text-primary"
          onClick={() => navigate(environmentPath(envId, 'containers') + '?state=problem')}
        >
          {t('ui.dashboard.viewProblems')}
          <ArrowRight />
        </Button>

        <Button
          size="icon-xs"
          variant="ghost"
          aria-expanded={expanded}
          aria-label={t(expanded ? 'ui.dashboard.showLess' : 'ui.dashboard.problems')}
          className="shrink-0 text-muted-foreground aria-expanded:bg-transparent aria-expanded:text-muted-foreground aria-expanded:hover:bg-muted aria-expanded:hover:text-foreground dark:aria-expanded:hover:bg-muted/50"
          onClick={() => setExpanded((v) => !v)}
        >
          <ChevronDown className={cn('size-4 transition-transform duration-200', !expanded && '-rotate-90')} />
        </Button>
      </div>

      <Expandable open={expanded}>
        <div className="max-h-[186px] divide-y divide-border overflow-y-auto border-t border-border">
          {items.map((c) => {
            const path = environmentPath(envId, 'containers', c.id)
            const severe = isSevere(c)
            const statusText = [
              c.status || c.state,
              c.health_status && !c.status.includes(c.health_status) ? c.health_status : null,
            ]
              .filter(Boolean)
              .join(' · ')
            const spinning = restart.isPending && restartingId === c.id

            return (
              <div
                key={c.id}
                className="flex items-center justify-between gap-4 px-5 py-3 transition-colors hover:bg-muted/25"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <span
                    aria-hidden
                    className={cn('mt-1.5 size-2 shrink-0 rounded-full', severe ? 'bg-destructive' : 'bg-amber-500')}
                  />
                  <div className="min-w-0">
                    <button
                      type="button"
                      className="block max-w-full truncate text-sm font-medium text-foreground transition-colors hover:text-primary hover:underline"
                      onClick={() => navigate(path)}
                    >
                      {c.name || c.id.slice(0, 12)}
                    </button>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground tabular-nums">
                      <span className={severe ? 'text-destructive' : 'text-amber-700 dark:text-amber-400'}>
                        {statusText}
                      </span>
                      {c.restart_count > 0 && (
                        <>
                          {' · '}
                          {t('ui.workbench.restarts')} {c.restart_count}
                        </>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    title={t('ui.containers.logs')}
                    aria-label={t('ui.containers.logs')}
                    className="text-muted-foreground hover:text-foreground"
                    onClick={() => navigate(path + '?tab=logs')}
                  >
                    <FileText className="size-3.5" />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    title={t('ui.containers.restart')}
                    aria-label={t('ui.containers.restart')}
                    className="text-muted-foreground hover:text-foreground"
                    disabled={restart.isPending}
                    onClick={() => restart.mutate(c.id)}
                  >
                    <RotateCcw className={cn('size-3.5', spinning && 'animate-spin')} />
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      </Expandable>
    </section>
  )
}
