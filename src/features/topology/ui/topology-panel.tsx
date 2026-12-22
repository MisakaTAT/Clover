import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useMemo, useRef, useState, type PointerEvent, type WheelEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { useQuery } from '@tanstack/react-query'
import { Box, Database, Layers3, Network, Scan, ZoomIn, ZoomOut } from 'lucide-react'
import { qk } from '@/shared/api/query-keys'
import { commands, type TopologyEdge, type TopologyGraph, type TopologyNodeKind } from '@/types/app-bindings'
import { environmentPath } from '@/shared/lib/app-router'
import { getErrorMessage } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { Switch } from '@/shared/ui/switch'
import {
  LoadingState,
  RefreshButton,
  PageShell,
  PageContent,
  PageToolbar,
  ToolbarButton,
  ToolbarSearch,
  FilterSelect,
  EmptyState,
} from '@/shared/components'
import {
  edgeLabelPoint,
  edgePath,
  filterGraph,
  kinds,
  layoutGraph,
  nodeHeight,
  nodeWidth,
  related,
} from '@/features/topology/model/graph'

const empty: TopologyGraph = { nodes: [], edges: [] }
const resources = {
  stack: ['stacks', 'ui.nav.stacks', Layers3, 'var(--chart-2)'],
  container: ['containers', 'ui.workspace.tabContainers', Box, 'var(--chart-3)'],
  network: ['networks', 'ui.workspace.tabNetworks', Network, 'var(--chart-1)'],
  volume: ['volumes', 'ui.workspace.tabVolumes', Database, 'var(--chart-4)'],
} as const

const MIN_ZOOM = 25
const MAX_ZOOM = 200
const clampZoom = (value: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(value)))
const clip = (s: string, limit: number) => (s.length > limit ? s.slice(0, limit - 1) + '…' : s)

function containerStatusColor(status: string) {
  const s = status.toLowerCase()
  if (s === 'running') return 'var(--chart-3)'
  if (s === 'restarting' || s === 'paused') return 'var(--chart-4)'
  if (s === 'dead') return 'var(--destructive)'
  return 'var(--muted-foreground)'
}

export default function TopologyPanel({ envId }: { envId: string }) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const query = useQuery({
    queryKey: qk.topology(envId),
    queryFn: () => commands.getTopologyGraph(envId),
    staleTime: 0,
  })
  const graph = query.data ?? empty
  const [search, setSearch] = usePageSearch()
  const [stack, setStack] = useState('')
  const [volumes, setVolumes] = useState(true)
  const [isolated, setIsolated] = useState(true)
  const [zoom, setZoom] = useState(100)
  const [hover, setHover] = useState('')
  const [panning, setPanning] = useState(false)
  const viewport = useRef<HTMLDivElement>(null)
  const dragState = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number; moved: boolean } | null>(null)

  const stacks = graph.nodes.filter((n) => n.kind === 'stack')
  const selected = stacks.some((n) => n.id === stack) ? stack : ''
  const visible = useMemo(
    () => filterGraph(graph, { search, stack: selected, volumes, isolated }),
    [graph, search, selected, volumes, isolated]
  )
  const layout = useMemo(() => layoutGraph(visible), [visible])
  const focus = hover && layout.positions.has(hover) ? related(visible.edges, [hover]) : null
  const open = (kind: TopologyNodeKind, id: string) => navigate(environmentPath(envId, resources[kind][0], id))

  const resetView = () => {
    setZoom(100)
    if (viewport.current) {
      viewport.current.scrollLeft = 0
      viewport.current.scrollTop = 0
    }
  }

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    if ((e.target as HTMLElement).closest('[role="link"]')) return
    const el = viewport.current
    if (!el) return
    dragState.current = { x: e.clientX, y: e.clientY, scrollLeft: el.scrollLeft, scrollTop: el.scrollTop, moved: false }
    setPanning(true)
    el.setPointerCapture?.(e.pointerId)
  }

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragState.current
    const el = viewport.current
    if (!drag || !el) return
    const dx = e.clientX - drag.x
    const dy = e.clientY - drag.y
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) drag.moved = true
    el.scrollLeft = drag.scrollLeft - dx
    el.scrollTop = drag.scrollTop - dy
  }

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragState.current) return
    dragState.current = null
    setPanning(false)
    viewport.current?.releasePointerCapture?.(e.pointerId)
  }

  const handleWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    const delta = e.deltaY < 0 ? 10 : -10
    setZoom((current) => clampZoom(current + delta))
  }

  const baseEdgeOpacity = visible.edges.length > 40 ? 0.28 : 0.48
  const inactiveEdges: TopologyEdge[] = []
  const activeEdges: TopologyEdge[] = []
  for (const e of visible.edges) {
    if (!layout.positions.has(e.source) || !layout.positions.has(e.target)) continue
    const active = Boolean(focus?.has(e.source) && focus.has(e.target))
    if (active) activeEdges.push(e)
    else inactiveEdges.push(e)
  }

  const renderEdge = (e: TopologyEdge, active: boolean) => {
    const a = layout.positions.get(e.source)!
    const b = layout.positions.get(e.target)!
    const path = edgePath(a, b)
    const labelPoint = edgeLabelPoint(a, b)
    return (
      <g key={e.source + '→' + e.target} className="group transition-opacity" opacity={focus && !active ? 0.08 : 1}>
        {e.label && <title>{e.label}</title>}
        <path
          d={path}
          fill="none"
          stroke={active ? 'var(--primary)' : 'var(--muted-foreground)'}
          strokeOpacity={active ? 1 : baseEdgeOpacity}
          strokeWidth={active ? 2 : 1.25}
          markerEnd="url(#edge-arrow)"
        />
        {e.label && (
          <>
            <path d={path} fill="none" stroke="transparent" strokeWidth={12} />
            <text
              x={labelPoint.x}
              y={labelPoint.y - 4}
              textAnchor="middle"
              stroke="var(--background)"
              strokeWidth="4"
              paintOrder="stroke"
              className={
                active
                  ? 'pointer-events-none fill-foreground text-[11px] font-medium'
                  : 'pointer-events-none fill-foreground text-[11px] opacity-0 group-hover:opacity-100'
              }
            >
              {e.label}
            </text>
          </>
        )}
      </g>
    )
  }

  const legendKinds = volumes ? kinds : kinds.slice(0, 3)

  return (
    <PageShell>
      <PageToolbar
        className="text-xs"
        right={
          <ButtonGroup aria-label={t('ui.nav.topology')}>
            <ToolbarButton
              iconOnly
              icon={ZoomOut}
              label={t('ui.topology.out')}
              disabled={zoom <= MIN_ZOOM}
              onClick={() => setZoom((z) => clampZoom(z - 10))}
            />
            <Button
              variant="outline"
              className="w-20 text-xs tabular-nums"
              onClick={resetView}
              aria-label={t('ui.topology.reset')}
              title={t('ui.topology.reset')}
            >
              <Scan />
              {zoom}%
            </Button>
            <ToolbarButton
              iconOnly
              icon={ZoomIn}
              label={t('ui.topology.in')}
              disabled={zoom >= MAX_ZOOM}
              onClick={() => setZoom((z) => clampZoom(z + 10))}
            />
          </ButtonGroup>
        }
        tools={<RefreshButton busy={query.isFetching} onClick={() => void query.refetch()} />}
      >
        <ToolbarSearch placeholder={t('ui.pageSearch.topology')} value={search} onChange={setSearch} />
        <FilterSelect
          size="default"
          className="max-w-52"
          label={t('ui.nav.stacks')}
          value={selected}
          onValueChange={setStack}
          options={[
            { value: '', label: t('ui.topology.all') },
            ...stacks.map((n) => ({ value: n.id, label: n.label })),
          ]}
        />
        <label className="flex cursor-pointer items-center gap-2 text-muted-foreground hover:text-foreground">
          <Switch size="sm" checked={volumes} onCheckedChange={setVolumes} />
          {t('ui.workspace.tabVolumes')}
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-muted-foreground hover:text-foreground">
          <Switch size="sm" checked={isolated} onCheckedChange={setIsolated} />
          {t('ui.topology.isolated')}
        </label>
      </PageToolbar>
      <PageContent bleed>
        {query.error && <p className="p-4 text-destructive">{getErrorMessage(query.error)}</p>}
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={viewport}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onWheel={handleWheel}
            style={
              visible.nodes.length
                ? {
                    backgroundImage:
                      'radial-gradient(color-mix(in oklch, var(--border) 90%, transparent) 1px, transparent 1px)',
                    backgroundSize: '20px 20px',
                  }
                : undefined
            }
            className={
              'min-h-0 flex-1 overflow-auto bg-background ' +
              (visible.nodes.length ? (panning ? 'cursor-grabbing select-none' : 'cursor-grab') : '')
            }
          >
            {query.isLoading ? (
              <LoadingState />
            ) : !visible.nodes.length ? (
              !query.error &&
              (graph.nodes.length ? (
                <EmptyState illustration="search" title={t('ui.topology.empty')} />
              ) : (
                <EmptyState
                  illustration="topology"
                  title={t('ui.nav.topology')}
                  description={t('ui.topology.emptyBody')}
                />
              ))
            ) : (
              <svg
                className="mx-auto block"
                width={(layout.width * zoom) / 100}
                height={(layout.height * zoom) / 100}
                viewBox={`0 0 ${layout.width} ${layout.height}`}
                aria-label={t('ui.nav.topology')}
              >
                <defs>
                  <marker id="edge-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                    <path d="M0 0 L6 3 L0 6 Z" fill="context-stroke" />
                  </marker>
                </defs>

                {layout.clusters.length > 1 &&
                  layout.clusters.map((cluster) => (
                    <rect
                      key={cluster.id}
                      x={cluster.x}
                      y={cluster.y}
                      width={cluster.width}
                      height={cluster.height}
                      rx={14}
                      fill="var(--card)"
                      fillOpacity={0.4}
                      stroke="var(--border)"
                      strokeWidth={1}
                      strokeDasharray="4 4"
                    />
                  ))}

                {layout.isolated && (
                  <g>
                    {layout.clusters.length > 0 && (
                      <line
                        x1={layout.isolated.x}
                        y1={layout.isolated.y - 14}
                        x2={layout.width - layout.isolated.x}
                        y2={layout.isolated.y - 14}
                        stroke="var(--border)"
                        strokeWidth={1}
                      />
                    )}
                    <text
                      x={layout.isolated.x + 2}
                      y={layout.isolated.y + 12}
                      className="fill-muted-foreground text-xs font-medium"
                    >
                      {t('ui.topology.isolated')} · {layout.isolated.count}
                    </text>
                  </g>
                )}

                {inactiveEdges.map((e) => renderEdge(e, false))}
                {activeEdges.map((e) => renderEdge(e, true))}

                {layout.nodes.map((n) => {
                  const pos = layout.positions.get(n.id)
                  if (!pos) return null
                  const [, title, Icon, color] = resources[n.kind]
                  const active = focus?.has(n.id)
                  const meta = [n.status, n.subtitle].filter(Boolean).join(' · ') || n.resource_id
                  const ips =
                    hover === n.id
                      ? visible.edges
                          .filter((e) => (e.source === n.id || e.target === n.id) && e.label)
                          .map((e) => e.label)
                          .join(', ')
                      : ''
                  return (
                    <g
                      key={n.id}
                      transform={`translate(${pos.x} ${pos.y})`}
                      role="link"
                      tabIndex={0}
                      aria-label={t(title) + ' · ' + n.label}
                      className="cursor-pointer transition-opacity"
                      opacity={focus && !active ? 0.35 : 1}
                      onMouseEnter={() => setHover(n.id)}
                      onMouseLeave={() => setHover('')}
                      onFocus={() => setHover(n.id)}
                      onBlur={() => setHover('')}
                      onClick={() => open(n.kind, n.resource_id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') open(n.kind, n.resource_id)
                      }}
                    >
                      <title>{[n.label, meta, ips].filter(Boolean).join('\n')}</title>
                      <rect
                        width={nodeWidth}
                        height={nodeHeight}
                        rx={10}
                        fill="var(--card)"
                        stroke={active ? color : 'var(--border)'}
                        strokeWidth={active ? 2 : 1}
                      />
                      <rect x={10} y={13} width={28} height={28} rx={8} fill={color} opacity={0.12} />
                      <Icon x={16} y={19} size={16} color={color} />
                      {n.kind === 'container' && n.status && (
                        <circle
                          cx={nodeWidth - 12}
                          cy={14}
                          r={3.5}
                          fill={containerStatusColor(n.status)}
                          aria-hidden="true"
                        />
                      )}
                      <svg x={46} y={0} width={nodeWidth - 62} height={nodeHeight}>
                        <text y={23} className="fill-foreground text-xs font-semibold">
                          {clip(n.label || n.resource_id, 17)}
                        </text>
                        <text y={40} className="fill-muted-foreground text-[10px]">
                          {clip(meta, 22)}
                        </text>
                      </svg>
                    </g>
                  )
                })}
              </svg>
            )}
          </div>

          {visible.nodes.length > 0 && (
            <div className="pointer-events-none absolute bottom-3 left-4 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card/90 px-3 py-1.5 text-[11px] text-muted-foreground tabular-nums shadow-xs backdrop-blur-xs">
              {legendKinds.map((kind) => {
                const [, title, , color] = resources[kind]
                return (
                  <span key={kind} className="inline-flex items-center gap-1.5">
                    <span className="size-2 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
                    <span>{t(title)}</span>
                    <span className="font-medium text-foreground">{layout.counts[kind]}</span>
                  </span>
                )
              })}
            </div>
          )}
        </div>
      </PageContent>
    </PageShell>
  )
}
