import { LoadingState } from '@/shared/components/loading-state'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { ScanSearch } from 'lucide-react'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { environmentPath } from '@/shared/lib/app-router'
import { getErrorMessage } from '@/shared/lib/errors'
import { useAdoptStack, useDiscoverExternalStacks } from '@/features/stacks/api/use-stacks'
import { StackPaths } from '@/features/stacks/ui/stack-editors'
import type { DiscoveredExternalStack } from '@/types/app-bindings'

export function AdoptStackDialog({ envId, onClose }: { envId: string; onClose: () => void }) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const projects = useDiscoverExternalStacks(envId)
  const adopt = useAdoptStack(envId)
  return (
    <StandardDialog
      open
      onOpenChange={onClose}
      title={t('ui.stacks.discover')}
      icon={ScanSearch}
      widthClassName="w-[min(680px,95vw)] min-w-0"
      disableClose={adopt.isPending}
    >
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">{t('ui.stacks.adoptHint')}</p>
        {projects.isPending ? (
          <LoadingState className="min-h-32" />
        ) : projects.error ? (
          <p role="alert">
            {getErrorMessage(projects.error)}{' '}
            <Button onClick={() => void projects.refetch()}>{t('ui.common.retry')}</Button>
          </p>
        ) : !projects.data?.length ? (
          t('ui.stacks.noExternal')
        ) : (
          projects.data.map((project) => (
            <Project
              key={project.project_name}
              project={project}
              busy={adopt.isPending}
              onAdopt={(directory, file) => {
                adopt.mutate(
                  { project_name: project.project_name, working_dir: directory, compose_file: file || null },
                  {
                    onSuccess: ({ summary }) => navigate(environmentPath(envId, 'stacks', summary.id)),
                  }
                )
              }}
            />
          ))
        )}
      </div>
    </StandardDialog>
  )
}

function Project({
  project,
  busy,
  onAdopt,
}: {
  project: DiscoveredExternalStack
  busy: boolean
  onAdopt: (directory: string, file: string) => void
}) {
  const { t } = useTranslation()
  const [directory, setDirectory] = useState(project.working_dir ?? '')
  const [file, setFile] = useState(project.compose_file ?? '')
  return (
    <fieldset disabled={busy} className="space-y-3 rounded-lg border p-3">
      <div className="flex items-center gap-3">
        <h3 className="truncate font-semibold">{project.project_name}</h3>
        <span className="text-xs text-muted-foreground">
          {project.total_containers
            ? t('ui.containers.runningStats', { running: project.running_containers, total: project.total_containers })
            : t('ui.stacks.configOnly')}
        </span>
        <Button
          size="sm"
          className="ml-auto"
          disabled={busy || !directory.trim()}
          onClick={() => onAdopt(directory.trim(), file.trim())}
        >
          {t('ui.stacks.adopt')}
        </Button>
      </div>
      {project.services.length > 0 && (
        <p className="text-xs break-all text-muted-foreground">
          {t('ui.stacks.servicesCount', { count: project.services.length })} {project.services.join(', ')}
        </p>
      )}
      <StackPaths adopting {...{ directory, file, setDirectory, setFile }} />
    </fieldset>
  )
}
