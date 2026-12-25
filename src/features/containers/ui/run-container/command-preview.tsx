import type { ReactNode } from 'react'
import { ArrowRight, ArrowLeftRight, HardDrive, TriangleAlert } from 'lucide-react'
import { ContainerIcon, ImageIcon, NetworkIcon } from '@/shared/lib/resource-icons'
import { useTranslation } from 'react-i18next'
import type { RunContainerFormValues } from '@/features/containers/model/run-container-schema'
import { cn } from '@/shared/lib/utils'

function MappingRow({ source, target, mode }: { source: ReactNode; target: string; mode: string }) {
  return (
    <li className="col-span-full grid grid-cols-subgrid items-baseline font-mono text-xs leading-5">
      <span className="min-w-0 wrap-anywhere">{source}</span>
      <ArrowRight aria-hidden className="mt-0.5 size-3.5 self-start text-muted-foreground" />
      <span className="min-w-0 wrap-anywhere">{target}</span>
      <span className="rounded bg-muted px-1.5 text-center text-[11px] font-medium text-muted-foreground">{mode}</span>
    </li>
  )
}

export function CommandPreview({ values }: { values: RunContainerFormValues }) {
  const { t } = useTranslation()
  const { ports, volumes, tmpfs, publishAllPorts } = values
  const showPorts = ports.length > 0 || publishAllPorts
  const mounts = volumes.length + tmpfs.length
  const mappings = 'grid grid-cols-[fit-content(48%)_auto_minmax(0,max-content)_auto] justify-start gap-x-2 gap-y-0.5'
  return (
    <section
      aria-label={t('ui.run.preview')}
      className="min-h-0 [scrollbar-width:none] overflow-y-auto overscroll-contain [&::-webkit-scrollbar]:hidden"
    >
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b pb-2.5">
        <h2 className="flex min-w-0 items-center gap-2 text-sm font-semibold">
          <ContainerIcon aria-hidden className="size-4 shrink-0 text-primary" />
          <span className="sr-only">{t('ui.run.containerName')}</span>
          <span className="wrap-anywhere">{values.name || t('ui.run.generatedName')}</span>
        </h2>
        <div className="flex min-w-0 items-center gap-1.5 font-mono text-xs text-muted-foreground">
          <ImageIcon className="size-3.5 shrink-0" aria-hidden />
          <span className="sr-only">{t('ui.run.image')}</span>
          <span className="wrap-anywhere">{values.image}</span>
        </div>
        <div className="ml-auto flex min-w-0 items-center gap-3 text-xs text-muted-foreground">
          <span className="flex min-w-0 items-center gap-1.5">
            <NetworkIcon className="size-3.5 shrink-0" aria-hidden />
            <span className="sr-only">{t('ui.run.network')}</span>
            <span className="wrap-anywhere">{values.network}</span>
          </span>
          <span className="shrink-0 border-l pl-3 tabular-nums">
            {t('ui.run.envTitle')} <span className="ml-1 font-medium text-foreground">{values.envEntries.length}</span>
          </span>
        </div>
      </header>
      {values.privileged && (
        <p className="mt-2 flex items-start gap-2 text-xs text-destructive">
          <TriangleAlert className="size-4 shrink-0" />
          {t('ui.run.privilegedHint')}
        </p>
      )}
      <div
        className={cn(
          'grid gap-4 pt-2.5',
          showPorts && mounts > 0 && '@xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @xl:gap-8'
        )}
      >
        {showPorts && (
          <div className="min-w-0 space-y-1.5">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <ArrowLeftRight className="size-3.5 text-muted-foreground" />
              {t('ui.run.ports')}
              {ports.length > 0 && <span className="text-xs text-muted-foreground tabular-nums">{ports.length}</span>}
            </h3>
            {publishAllPorts && <p className="text-xs text-muted-foreground">{t('ui.run.portModePublishAll')}</p>}
            <ul className={mappings}>
              {ports.map(({ hostIp, hostPort, containerPort, protocol }, index) => {
                const host = hostIp.includes(':') ? '[' + hostIp + ']' : hostIp
                const source = hostPort ? (
                  [host, hostPort].filter(Boolean).join(':')
                ) : (
                  <>
                    {host ? host + ':' : ''}
                    <span className="font-sans text-muted-foreground">{t('ui.run.assignedPort')}</span>
                  </>
                )
                return (
                  <MappingRow
                    key={index}
                    source={source}
                    target={String(containerPort)}
                    mode={protocol.toUpperCase()}
                  />
                )
              })}
            </ul>
          </div>
        )}
        {mounts > 0 && (
          <div className="min-w-0 space-y-1.5">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <HardDrive className="size-3.5 text-muted-foreground" />
              {t('ui.run.volumes')}
              <span className="text-xs text-muted-foreground tabular-nums">{mounts}</span>
            </h3>
            <ul className={mappings}>
              {volumes.map((volume, index) => (
                <MappingRow
                  key={index}
                  source={volume.hostPath}
                  target={volume.containerPath}
                  mode={volume.readOnly ? 'RO' : 'RW'}
                />
              ))}
              {tmpfs.map(({ key, value }) => (
                <MappingRow
                  key={key}
                  source="tmpfs"
                  target={key}
                  mode={value.split(',').includes('ro') ? 'RO' : 'RW'}
                />
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  )
}
