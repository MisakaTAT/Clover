import { MISSING_VALUE } from '@/shared/lib/format'
import { eventGroup, eventResource, resources } from '@/features/events/ui/event-resource'
import { compact, flex, TableText, ColumnSettings } from '@/shared/components/data-table'
import { useResourceTable } from '@/features/resources/model/use-resource-table'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { MAX_EVENTS } from '@/shared/api/events/event-history'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Activity, Pause, Play, Trash2 } from 'lucide-react'
import type { DockerEvent, EventStreamStatus } from '@/types/app-bindings'
import { useLocation } from 'wouter'
import { EventDetailDialog } from '@/features/events/ui/event-detail-dialog'
import { usePageParam } from '@/shared/hooks/use-page-params'
import { linkedDetailPath, resourcePath } from '@/shared/lib/workspace-nav'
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
  envId: string
  events: DockerEvent[]
  status: EventStreamStatus
  onClear: () => void
  onPause: () => void
  onResume: () => void
  getUnseenCount: () => number
  subscribeUnseen?: (notify: () => void) => () => void
}

const noopSubscribe = () => () => {}
const zeroCount = () => 0

function PauseToggleButton({
  paused,
  disabled,
  getUnseenCount,
  subscribeUnseen = noopSubscribe,
  onToggle,
}: {
  paused: boolean
  disabled: boolean
  getUnseenCount?: () => number
  subscribeUnseen?: (notify: () => void) => () => void
  onToggle: () => void
}) {
  const { t } = useTranslation()
  const count = useSyncExternalStore(subscribeUnseen, paused && getUnseenCount ? getUnseenCount : zeroCount)
  const unseen = paused ? count : 0
  const unseenLabel = unseen > 0 ? '+' + unseen : undefined
  return (
    <ToolbarButton
      iconOnly
      size={unseen > 0 ? 'default' : 'icon'}
      icon={paused ? Play : Pause}
      aria-description={unseenLabel}
      label={t(paused ? 'ui.events.resume' : 'ui.events.pause')}
      disabled={disabled}
      onClick={onToggle}
    >
      {unseenLabel && <span className="text-xs tabular-nums">{unseenLabel}</span>}
    </ToolbarButton>
  )
}

const TYPE_FILTERS = [
  { key: 'all', labelKey: 'ui.events.filterAll', icon: Activity } as const,
  ...Object.entries(resources).map(([key, resource]) => ({ key, ...resource })),
]

const streamStatus = {
  connected: { tone: 'success', label: 'ui.events.connected' },
  connecting: { tone: 'info', label: 'ui.events.connecting' },
  disconnected: { tone: 'pending', label: 'ui.events.reconnecting' },
  stopped: { tone: 'muted', label: 'ui.events.stopped' },
} as const

export default function EventPanel({
  envId,
  events,
  status,
  onClear,
  onPause,
  onResume,
  getUnseenCount,
  subscribeUnseen,
}: EventPanelProps) {
  const { t } = useTranslation()
  const [location, navigate] = useLocation()
  const [search, setSearch] = usePageSearch()
  const [type, setType] = usePageParam('type')
  const typeFilter = TYPE_FILTERS.find((filter) => filter.key === type)?.key ?? 'all'
  const [paused, setPaused] = useState(false)
  const [snapshot, setSnapshot] = useState<DockerEvent[]>([])
  const [selectedEvent, setSelectedEvent] = useState<DockerEvent | null>(null)

  const displayedEvents = paused ? snapshot : events

  useEffect(() => {
    if (!paused) return
    return () => {
      onResume()
    }
  }, [paused, onResume])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return displayedEvents.filter((ev) => {
      if (typeFilter !== 'all' && eventGroup(ev.event_type) !== typeFilter) return false
      if (q) {
        return (
          ev.event_type.toLowerCase().includes(q) ||
          ev.action.toLowerCase().includes(q) ||
          ev.actor_name.toLowerCase().includes(q) ||
          ev.actor_id.toLowerCase().includes(q) ||
          ev.actor_image.toLowerCase().includes(q) ||
          ev.detail.toLowerCase().includes(q) ||
          ev.scope.toLowerCase().includes(q) ||
          ev.attributes.some(({ key, value }) => key.toLowerCase().includes(q) || value.toLowerCase().includes(q))
        )
      }
      return true
    })
  }, [displayedEvents, typeFilter, search])

  const typeCounts = useMemo(() => {
    const counts: Record<string, number> = { all: displayedEvents.length }
    for (const ev of displayedEvents) {
      const type = eventGroup(ev.event_type)
      counts[type] = (counts[type] || 0) + 1
    }
    return counts
  }, [displayedEvents])

  function openResource(event: DockerEvent) {
    const { section, target } = eventResource(event)
    if (!section || !target) return
    if (section === 'images') {
      navigate(resourcePath(envId, section, target))
      return
    }
    const from = new URLSearchParams()
    if (search) from.set('q', search)
    if (typeFilter !== 'all') from.set('type', typeFilter)
    navigate(linkedDetailPath(envId, section, target, location, from))
  }

  const eventColumns = useMemo<ColumnDef<DockerEvent>[]>(
    () => [
      {
        id: 'time',
        ...compact('clock'),
        enableHiding: false,
        header: t('ui.events.colTime'),
        cell: ({ row }) => <span className="tabular-nums">{row.original.time || MISSING_VALUE}</span>,
      },
      {
        id: 'type',
        accessorFn: (row) => row.event_type,
        ...compact('eventType'),
        header: t('ui.events.colType'),
        cell: ({ row }) => {
          const { icon: Icon } = eventResource(row.original)
          return (
            <span className="inline-flex max-w-full min-w-0 items-center gap-1.5">
              <Icon className="size-3.5" />
              <span className="min-w-0 truncate">{row.original.event_type_label || row.original.event_type}</span>
            </span>
          )
        },
      },
      {
        id: 'action',
        accessorFn: (row) => row.action,
        ...compact('eventAction'),
        header: t('ui.events.colAction'),
        cell: ({ row }) => (
          <span
            title={row.original.action}
            className={`block truncate ${toneText({ tone: row.original.action_tone as BadgeTone })}`}
          >
            {row.original.action || MISSING_VALUE}
          </span>
        ),
      },
      {
        id: 'name',
        accessorFn: (row) => row.actor_name,
        ...flex(188, 3),
        header: t('ui.common.name'),
        cell: ({ row }) =>
          row.original.actor_name ? (
            <TableText value={row.original.actor_name} className="font-medium text-foreground" />
          ) : (
            MISSING_VALUE
          ),
      },
      {
        id: 'image',
        accessorFn: (row) => row.actor_image,
        ...flex(164, 2),
        header: t('ui.events.colImage'),
        cell: ({ row }) =>
          row.original.actor_image ? (
            <TableText value={row.original.actor_image} className="font-mono text-xs" />
          ) : (
            MISSING_VALUE
          ),
      },
      {
        id: 'detail',
        accessorFn: (row) => row.detail,
        ...flex(196, 4),
        header: t('ui.events.colDetail'),
        cell: ({ row }) => (row.original.detail ? <TableText value={row.original.detail} /> : MISSING_VALUE),
      },
      {
        id: 'id',
        accessorFn: (row) => row.actor_id,
        ...compact('id'),
        header: 'ID',
        cell: ({ row }) =>
          row.original.actor_id ? (
            <span className="font-mono text-xs" title={row.original.actor_id}>
              {row.original.actor_id.slice(0, 12)}
            </span>
          ) : (
            MISSING_VALUE
          ),
      },
      {
        id: 'scope',
        accessorFn: (row) => row.scope,
        ...compact('scope'),
        header: t('ui.events.scope'),
        cell: ({ row }) => (row.original.scope ? <TableText value={row.original.scope} /> : MISSING_VALUE),
      },
    ],
    [t]
  )

  const controls = useResourceTable('events', eventColumns)
  return (
    <PageShell>
      <PageToolbar
        right={
          <>
            {(paused || events.length >= MAX_EVENTS) && (
              <span className="text-xs text-muted-foreground">
                {t('ui.events.historyLimit', { limit: MAX_EVENTS })}
              </span>
            )}
            <StatusLabel tone={streamStatus[status].tone}>
              {t(paused ? 'ui.events.paused' : streamStatus[status].label)}
            </StatusLabel>
          </>
        }
        tools={
          <>
            <PauseToggleButton
              paused={paused}
              disabled={!events.length && !snapshot.length}
              getUnseenCount={getUnseenCount}
              subscribeUnseen={subscribeUnseen}
              onToggle={() => {
                if (paused) {
                  setPaused(false)
                  setSnapshot([])
                } else {
                  setSnapshot(events)
                  onPause()
                  setPaused(true)
                }
              }}
            />
            <ColumnSettings {...controls} />
            <ToolbarButton
              iconOnly
              icon={Trash2}
              label={t('ui.events.clear')}
              onClick={() => {
                setPaused(false)
                setSnapshot([])
                setSelectedEvent(null)
                onClear()
              }}
              disabled={!events.length && !snapshot.length}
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
              onClick={() => setType(f.key === 'all' || typeFilter === f.key ? '' : f.key)}
              className="gap-1.5 px-2"
            >
              <f.icon className="size-3.5" />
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
          loading={status === 'connecting' && !displayedEvents.length}
          getRowId={(ev) => ev.event_id}
          onRowClick={setSelectedEvent}
          empty={
            search.trim() || typeFilter !== 'all'
              ? {
                  illustration: 'search',
                  title: t('ui.events.noMatch'),
                  onClearFilters: () => {
                    setSearch('')
                    navigate(location, { replace: true })
                  },
                }
              : { illustration: 'events', title: t('ui.workspace.tabEvents'), description: t('ui.events.waiting') }
          }
        />
        {selectedEvent && (
          <EventDetailDialog
            event={selectedEvent}
            onClose={() => setSelectedEvent(null)}
            onOpenResource={() => openResource(selectedEvent)}
          />
        )}
      </PageContent>
    </PageShell>
  )
}
