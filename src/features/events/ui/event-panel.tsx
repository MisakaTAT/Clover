import { compact, flex, TableText, ColumnSettings } from '@/shared/components/data-table'
import { useResourceTable } from '@/features/resources/model/use-resource-table'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Activity, Box, CircleDot, Database, Layers, Share2, Trash2 } from 'lucide-react'
import type { DockerEvent, EventStreamStatus } from '@/types/app-bindings'
import { Button } from '@/shared/ui/button'
import {
  DataTable,
  PageShell,
  PageToolbar,
  ToolbarFilters,
  ToolbarButton,
  PageContent,
  ToolbarSearch,
  StatusLabel,
  type ColumnDef,
} from '@/shared/components'
import { toneText, type BadgeTone } from '@/shared/styles/variants'

interface EventPanelProps {
  events: DockerEvent[]
  status: EventStreamStatus
  onClear: () => void
}

type TypeFilter = 'all' | 'container' | 'image' | 'network' | 'volume'

type TypeFilterLabelKey = `ui.events.filter${'All' | 'Container' | 'Image' | 'Network' | 'Volume'}`

const TYPE_FILTERS: { key: TypeFilter; labelKey: TypeFilterLabelKey; icon: React.ReactNode }[] = [
  { key: 'all', labelKey: 'ui.events.filterAll', icon: <Activity className="size-3.5" /> },
  { key: 'container', labelKey: 'ui.events.filterContainer', icon: <Box className="size-3.5" /> },
  { key: 'image', labelKey: 'ui.events.filterImage', icon: <Layers className="size-3.5" /> },
  { key: 'network', labelKey: 'ui.events.filterNetwork', icon: <Share2 className="size-3.5" /> },
  { key: 'volume', labelKey: 'ui.events.filterVolume', icon: <Database className="size-3.5" /> },
]

function typeIcon(icon: string) {
  switch (icon) {
    case 'container':
      return <Box className="size-3.5" />
    case 'box':
      return <Box className="size-3.5" />
    case 'image':
      return <Layers className="size-3.5" />
    case 'layers':
      return <Layers className="size-3.5" />
    case 'network':
      return <Share2 className="size-3.5" />
    case 'share-2':
      return <Share2 className="size-3.5" />
    case 'volume':
      return <Database className="size-3.5" />
    case 'database':
      return <Database className="size-3.5" />
    default:
      return <CircleDot className="size-3.5" />
  }
}

const streamStatus = {
  connected: { tone: 'success', label: 'ui.events.connected' },
  connecting: { tone: 'info', label: 'ui.events.connecting' },
  disconnected: { tone: 'pending', label: 'ui.events.reconnecting' },
  stopped: { tone: 'muted', label: 'ui.events.stopped' },
} as const

export default function EventPanel({ events, status, onClear }: EventPanelProps) {
  const { t } = useTranslation()
  const [search, setSearch] = usePageSearch()
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all')

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return events.filter((ev) => {
      if (typeFilter !== 'all' && ev.event_type !== typeFilter) return false
      if (q) {
        return (
          ev.event_type.toLowerCase().includes(q) ||
          ev.action.toLowerCase().includes(q) ||
          ev.actor_name.toLowerCase().includes(q) ||
          ev.actor_id.toLowerCase().includes(q) ||
          ev.actor_image.toLowerCase().includes(q) ||
          ev.detail.toLowerCase().includes(q) ||
          ev.scope.toLowerCase().includes(q)
        )
      }
      return true
    })
  }, [events, typeFilter, search])

  const typeCounts = useMemo(() => {
    const counts: Record<string, number> = { all: events.length }
    for (const ev of events) {
      counts[ev.event_type] = (counts[ev.event_type] || 0) + 1
    }
    return counts
  }, [events])

  const eventColumns = useMemo<ColumnDef<DockerEvent>[]>(
    () => [
      {
        id: 'time',
        ...compact('clock'),
        enableHiding: false,
        header: t('ui.events.colTime'),
        cell: ({ row }) => row.original.time || '-',
      },
      {
        id: 'type',
        accessorFn: (row) => row.event_type,
        ...compact('eventType'),
        header: t('ui.events.colType'),
        cell: ({ row }) => (
          <span className="inline-flex max-w-full min-w-0 items-center gap-1.5">
            {typeIcon(row.original.event_type_icon)}
            <span className="min-w-0 truncate">{row.original.event_type_label || row.original.event_type}</span>
          </span>
        ),
      },
      {
        id: 'action',
        accessorFn: (row) => row.action,
        ...compact('eventAction'),
        enableHiding: false,
        header: t('ui.events.colAction'),
        cell: ({ row }) => (
          <span title={row.original.action} className={toneText({ tone: row.original.action_tone as BadgeTone })}>
            {row.original.action}
          </span>
        ),
      },
      {
        id: 'name',
        accessorFn: (row) => row.actor_name,
        ...flex(188, 3),
        enableHiding: false,
        header: t('ui.common.name'),
        cell: ({ row }) => <TableText value={row.original.actor_name || '-'} className="font-medium text-foreground" />,
      },
      {
        id: 'image',
        accessorFn: (row) => row.actor_image,
        ...flex(164, 2),
        header: t('ui.events.colImage'),
        cell: ({ row }) => <TableText value={row.original.actor_image || '-'} />,
      },
      {
        id: 'detail',
        accessorFn: (row) => row.detail,
        ...flex(196, 4),
        header: t('ui.events.colDetail'),
        cell: ({ row }) => <span title={row.original.detail || undefined}>{row.original.detail || '-'}</span>,
      },
      {
        id: 'id',
        accessorFn: (row) => row.actor_id,
        ...compact('id'),
        header: 'ID',
        cell: ({ row }) => (
          <span className="font-mono text-xs" title={row.original.actor_id || undefined}>
            {row.original.actor_id?.slice(0, 12) || '-'}
          </span>
        ),
      },
    ],
    [t]
  )

  const controls = useResourceTable('events', eventColumns)
  return (
    <PageShell>
      <PageToolbar
        right={<StatusLabel tone={streamStatus[status].tone}>{t(streamStatus[status].label)}</StatusLabel>}
        tools={
          <>
            <ColumnSettings {...controls} />
            <ToolbarButton
              iconOnly
              icon={Trash2}
              label={t('ui.events.clear')}
              onClick={onClear}
              disabled={!events.length}
            />
          </>
        }
      >
        <ToolbarSearch placeholder={t('ui.pageSearch.events')} value={search} onChange={setSearch} />
        <ToolbarFilters label={t('ui.events.typeFilter')}>
          {TYPE_FILTERS.map((f) => (
            <Button
              variant="ghost"
              size="sm"
              key={f.key}
              title={t(f.labelKey)}
              aria-pressed={typeFilter === f.key}
              onClick={() => setTypeFilter(f.key)}
              className="gap-1.5 px-2"
            >
              {f.icon}
              <span className="@max-4xl:sr-only">{t(f.labelKey)}</span>
              <span className="text-xs tabular-nums opacity-70">{typeCounts[f.key] || 0}</span>
            </Button>
          ))}
        </ToolbarFilters>
      </PageToolbar>
      <PageContent bleed>
        <DataTable<DockerEvent>
          label={t('ui.workspace.tabEvents')}
          {...controls}
          rowHeight={44}
          data={filtered}
          loading={status === 'connecting' && !events.length}
          getRowId={(ev) => ev.event_id}
          empty={
            events.length
              ? { illustration: 'search', title: t('ui.events.noMatch') }
              : { illustration: 'events', title: t('ui.workspace.tabEvents'), description: t('ui.events.waiting') }
          }
        />
      </PageContent>
    </PageShell>
  )
}
