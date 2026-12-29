import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ArrowUp, Check, ChevronRight, File, FileCode2, Folder, Home, Search } from 'lucide-react'
import { qk } from '@/shared/api/query-keys'
import { LoadingState } from '@/shared/components'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { commands } from '@/types/app-bindings'

function pathSegments(path: string) {
  if (!path || path === '/') return [{ label: '/', path: '/' }]
  const parts = path.split('/').filter(Boolean)
  const segments = path.startsWith('/') ? [{ label: '/', path: '/' }] : []
  let acc = ''
  for (const part of parts) {
    acc = acc ? `${acc}/${part}` : path.startsWith('/') ? `/${part}` : part
    segments.push({ label: part, path: acc })
  }
  return segments
}

function joinPath(base: string, child: string) {
  return base === '/' ? `/${child}` : `${base}/${child}`
}

function isYamlFile(name: string) {
  const lower = name.toLowerCase()
  return lower.endsWith('.yml') || lower.endsWith('.yaml')
}

export function HostDirPickerDialog({
  envId,
  initialPath,
  requireCompose = false,
  onSelect,
  onClose,
}: {
  envId: string
  initialPath?: string
  requireCompose?: boolean
  onSelect: (path: string, composeFile: string | null, explicitFile?: boolean) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [target, setTarget] = useState<string | null>(() => initialPath?.trim() || null)
  const [filter, setFilter] = useState('')
  const [pickedFile, setPickedFile] = useState<{ dir: string; file: string } | null>(null)

  const query = useQuery({
    queryKey: [...qk.environment(envId), 'host-dirs', target ?? '~'],
    queryFn: () => commands.listHostDirs(envId, target),
    retry: false,
  })

  const data = query.data
  const currentPath = data?.path ?? target ?? ''
  const manualFile = data && pickedFile?.dir === data.path ? pickedFile.file : null
  const activeFile = manualFile ?? data?.compose_file ?? null
  const canConfirm = Boolean(data?.selectable && (!requireCompose || activeFile))
  const segments = useMemo(() => (data ? pathSegments(data.path) : []), [data])
  const entries = useMemo(() => {
    const all = data?.entries ?? []
    const q = filter.trim().toLowerCase()
    return q ? all.filter((entry) => entry.name.toLowerCase().includes(q)) : all
  }, [data?.entries, filter])

  function enter(nextPath: string | null) {
    setFilter('')
    setPickedFile(null)
    setTarget(nextPath)
  }

  function confirm(fileOverride?: string) {
    if (!data?.selectable) return
    const chosen = fileOverride ?? activeFile
    if (requireCompose && !chosen) return
    onSelect(data.path, chosen, Boolean(fileOverride || manualFile))
    onClose()
  }

  const footerText =
    data && !data.selectable
      ? t('ui.stacks.dirUnselectable')
      : data && requireCompose && !activeFile
        ? t('ui.stacks.dirNeedCompose')
        : activeFile && currentPath
          ? joinPath(currentPath, activeFile)
          : currentPath

  return (
    <StandardDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      widthClassName="w-[min(560px,94vw)]"
      title={t('ui.stacks.browseDir')}
      footer={
        <div className="flex items-center justify-end gap-2">
          <span className="mr-auto truncate font-mono text-xs text-muted-foreground" title={footerText || undefined}>
            {footerText}
          </span>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('ui.common.cancel')}
          </Button>
          <Button type="button" disabled={!canConfirm} onClick={() => confirm()}>
            {t('ui.stacks.selectDir')}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {/* Navigation & Breadcrumbs */}
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            title={data?.home ?? '~'}
            aria-label={data?.home ?? '~'}
            disabled={!data || data.path === data.home}
            onClick={() => data && enter(data.home)}
          >
            <Home className="size-3.5" />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            title={t('ui.workbench.parentDirectory')}
            aria-label={t('ui.workbench.parentDirectory')}
            disabled={!data?.parent}
            onClick={() => data?.parent && enter(data.parent)}
          >
            <ArrowUp className="size-3.5" />
          </Button>
          <div className="flex h-7 min-w-0 flex-1 items-center gap-0.5 overflow-x-auto rounded-md border bg-muted/30 px-2 font-mono text-xs">
            {segments.map((seg, idx) => (
              <span key={seg.path} className="inline-flex shrink-0 items-center gap-0.5">
                {idx > 0 && <ChevronRight className="size-3 text-muted-foreground/60" aria-hidden />}
                <button
                  type="button"
                  className={
                    idx === segments.length - 1
                      ? 'font-medium text-foreground'
                      : 'cursor-pointer text-muted-foreground hover:text-foreground hover:underline'
                  }
                  disabled={idx === segments.length - 1}
                  onClick={() => enter(seg.path)}
                >
                  {seg.label}
                </button>
              </span>
            ))}
          </div>
        </div>

        {/* Filter */}
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={filter}
            placeholder={t('ui.stacks.dirFilter')}
            className="h-8 pl-8 text-xs"
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>

        {/* Directory & file list */}
        <div className="h-64 overflow-y-auto rounded-lg border bg-card">
          {query.isPending ? (
            <LoadingState />
          ) : query.error ? (
            <div className="p-3">
              <QueryErrorAlert compact error={query.error} onRetry={query.refetch} />
            </div>
          ) : entries.length === 0 ? (
            <p className="flex h-full items-center justify-center text-xs text-muted-foreground">
              {t('ui.stacks.dirEmpty')}
            </p>
          ) : (
            <div className="divide-y divide-border/50">
              {entries.map((entry) => {
                if (entry.is_dir) {
                  return (
                    <button
                      key={`dir:${entry.name}`}
                      type="button"
                      className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left text-xs transition-colors hover:bg-muted/60"
                      onClick={() => data && enter(joinPath(data.path, entry.name))}
                    >
                      <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1 truncate font-mono">{entry.name}</span>
                      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden />
                    </button>
                  )
                }
                const yamlFile = isYamlFile(entry.name)
                if (yamlFile && data?.selectable) {
                  const selected = entry.name === activeFile
                  const isDetected = entry.name === data.compose_file
                  return (
                    <button
                      key={`file:${entry.name}`}
                      type="button"
                      aria-pressed={selected}
                      className={cn(
                        'flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left text-xs transition-colors hover:bg-muted/60',
                        selected && 'bg-primary/5'
                      )}
                      onClick={() => setPickedFile({ dir: data.path, file: entry.name })}
                      onDoubleClick={() => confirm(entry.name)}
                    >
                      <FileCode2
                        className={
                          selected || isDetected
                            ? 'size-3.5 shrink-0 text-primary'
                            : 'size-3.5 shrink-0 text-muted-foreground'
                        }
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1 truncate font-mono font-medium text-foreground">
                        {entry.name}
                      </span>
                      {isDetected && <span className="shrink-0 text-2xs text-muted-foreground">Compose</span>}
                      {selected && <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
                    </button>
                  )
                }
                return (
                  <div
                    key={`file:${entry.name}`}
                    className="flex items-center gap-2.5 px-3 py-2 text-xs text-muted-foreground"
                  >
                    <File className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden />
                    <span className="min-w-0 flex-1 truncate font-mono">{entry.name}</span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </StandardDialog>
  )
}
