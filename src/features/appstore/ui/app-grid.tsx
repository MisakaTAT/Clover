import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Loader2, PackagePlus } from 'lucide-react'
import { useVisibleAppIcons } from '@/features/appstore/api/use-appstore'
import { pickAppShortDesc } from '@/features/appstore/model/app-locale'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { TemplateIcon } from '@/shared/lib/resource-icons'
import { cardShell } from '@/shared/styles/variants'
import { Card } from '@/shared/ui/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import type { AppListItem, StackSummary } from '@/types/app-bindings'

interface Props {
  installing?: string
  apps: AppListItem[]
  stacks?: StackSummary[]
  onOpen: (app: AppListItem, mode: 'readme' | 'install') => void
  onStack: (id: string, offset: number) => void
}

const rowHeight = 76
const gap = 12
const minimumWidth = 240

export function AppGrid({ apps, installing, stacks, onOpen, onStack }: Props) {
  const viewport = useRef<HTMLDivElement>(null)
  const [columns, setColumns] = useState(1)
  const params = usePageParams()
  const initialOffset = Math.max(0, Number(params.get('scroll')) || 0)
  useLayoutEffect(() => {
    const el = viewport.current!
    const measure = () => setColumns(Math.max(1, Math.floor((el.clientWidth - 32 + gap) / (minimumWidth + gap))))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const rows = useVirtualizer({
    count: Math.ceil(apps.length / columns),
    getScrollElement: () => viewport.current,
    estimateSize: () => rowHeight,
    gap,
    initialOffset,
    initialRect: { width: 0, height: 720 },
    overscan: 1,
  })
  const previous = useRef(apps)
  useLayoutEffect(() => {
    if (previous.current !== apps) rows.scrollToOffset(0)
    previous.current = apps
  }, [apps, rows])
  const source = apps[0]?.source_id
  const visibleApps = rows.getVirtualItems().flatMap(({ index }) => apps.slice(index * columns, (index + 1) * columns))
  const visibleKeys = visibleApps.map((app) => app.key)
  const visibleKeysSig = visibleKeys.join('\0')
  const [settledIcons, setSettledIcons] = useState<{ source: string | undefined; keys: string[] }>(() => ({
    source,
    keys: visibleKeys,
  }))
  useEffect(() => {
    const nextKeys = visibleKeysSig ? visibleKeysSig.split('\0') : []
    if (settledIcons.source !== source || settledIcons.keys.length === 0) {
      setSettledIcons({ source, keys: nextKeys })
      return
    }
    const timer = setTimeout(() => setSettledIcons({ source, keys: nextKeys }), 120)
    return () => clearTimeout(timer)
  }, [source, visibleKeysSig, settledIcons.source, settledIcons.keys.length])
  const iconKeys = settledIcons.source === source ? settledIcons.keys : visibleKeys
  const icons = useVisibleAppIcons(source, iconKeys)
  const handleStack = useCallback((id: string) => onStack(id, viewport.current?.scrollTop ?? 0), [onStack])
  const installed = useMemo(() => {
    const byKey = new Map<string, StackSummary[]>()
    for (const stack of stacks ?? []) {
      const meta = stack.source_meta
      if (stack.source_type !== 'appstore' || !meta || typeof meta !== 'object') continue
      if (
        !('source_id' in meta) ||
        meta.source_id !== source ||
        !('app_key' in meta) ||
        typeof meta.app_key !== 'string'
      )
        continue
      const group = byKey.get(meta.app_key) ?? []
      group.push(stack)
      byKey.set(meta.app_key, group)
    }
    return byKey
  }, [source, stacks])
  return (
    <div ref={viewport} className="min-h-0 flex-1 overflow-y-auto p-4 [overflow-anchor:none]">
      <div className="relative" style={{ height: rows.getTotalSize() }}>
        {rows.getVirtualItems().map(({ index, start }) => (
          <div
            key={index}
            ref={rows.measureElement}
            data-index={index}
            className="absolute inset-x-0 top-0 grid"
            style={{
              transform: 'translateY(' + start + 'px)',
              gridTemplateColumns: 'repeat(' + columns + ', minmax(0, 1fr))',
              gap,
            }}
          >
            {apps.slice(index * columns, (index + 1) * columns).map((app) => (
              <AppCard
                key={app.key}
                app={app}
                icon={icons.get(app.key) ?? ''}
                installing={installing === app.key}
                onOpen={onOpen}
                installed={installed.get(app.key)}
                onStack={handleStack}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

const AppCard = memo(function AppCard({
  app,
  icon,
  onOpen,
  installed,
  installing,
  onStack,
}: Pick<Props, 'onOpen'> & {
  app: AppListItem
  icon: string
  installing: boolean
  installed?: StackSummary[]
  onStack: (id: string) => void
}) {
  const { t, i18n } = useTranslation()
  return (
    <Card
      className={`group cursor-pointer ${cardShell} p-4 transition-colors hover:border-primary/30`}
      onClick={() => onOpen(app, 'readme')}
    >
      <div className="flex items-start gap-2.5">
        <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">
          {icon ? (
            <img src={`data:image/png;base64,${icon}`} alt={app.name} className="size-full object-cover" />
          ) : (
            <TemplateIcon className="size-5 text-muted-foreground" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-sm font-medium text-foreground">{app.name}</h3>
            {!!installed?.length && <InstalledLink stacks={installed} onStack={onStack} />}
            <button
              className={
                'ml-auto shrink-0 rounded-md p-1 transition-opacity group-hover:opacity-100 hover:bg-primary/10 ' +
                (installing ? '' : 'opacity-0')
              }
              title={t(installing ? 'ui.appstore.installing' : 'ui.appstore.install')}
              onClick={(event) => {
                event.stopPropagation()
                onOpen(app, 'install')
              }}
            >
              {installing ? (
                <Loader2 className="size-3.5 animate-spin text-primary" />
              ) : (
                <PackagePlus className="size-3.5 text-primary" />
              )}
            </button>
          </div>
          <p className="mt-0.5 line-clamp-1 text-2xs leading-relaxed text-muted-foreground">
            {pickAppShortDesc(app, i18n.language) || t('ui.appstore.noDescription')}
          </p>
        </div>
      </div>
    </Card>
  )
})

function InstalledLink({ stacks, onStack }: { stacks: StackSummary[]; onStack: (id: string) => void }) {
  const { t } = useTranslation()
  const label = t('ui.appstore.installedBadge')
  const className = 'shrink-0 cursor-pointer text-2xs font-medium text-primary hover:underline'
  if (stacks.length === 1) {
    const [stack] = stacks
    return (
      <button
        type="button"
        className={className}
        title={stack.name}
        onClick={(event) => {
          event.stopPropagation()
          onStack(stack.id)
        }}
      >
        {label}
      </button>
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={className} onClick={(event) => event.stopPropagation()}>
        {label}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto max-w-64" onClick={(event) => event.stopPropagation()}>
        {stacks.map((stack) => (
          <DropdownMenuItem key={stack.id} onClick={() => onStack(stack.id)}>
            <span className="truncate" title={stack.name}>
              {stack.name}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
