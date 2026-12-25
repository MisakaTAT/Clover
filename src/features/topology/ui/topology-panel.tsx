import { MIN_ZOOM, MAX_ZOOM, useGraphZoom } from '@/features/topology/ui/use-graph-zoom'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useCallback, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronUp, Scan, ZoomIn, ZoomOut } from 'lucide-react'
import { qk } from '@/shared/api/query-keys'
import { commands, type TopologyGraph, type TopologyNode } from '@/types/app-bindings'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { linkedDetailPath } from '@/shared/lib/workspace-nav'
import { SearchInput } from '@/shared/components/search-input'
import { StackPicker } from '@/features/topology/ui/stack-picker'
import { NodeDetails } from '@/features/topology/ui/node-details'
import { resources } from '@/features/topology/ui/resources'
import { TopologyGraphView } from '@/features/topology/ui/topology-graph'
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
  EmptyState,
} from '@/shared/components'
import {
  subset,
  filterGraph,
  kinds,
  layoutGraph,
  nodeHeight,
  nodeWidth,
  related,
} from '@/features/topology/model/graph'

const empty: TopologyGraph = { nodes: [], edges: [] }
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
  const params = usePageParams()
  const [initial] = useState(params)
  const [stack, setStack] = useState(initial.get('stack') ?? '')
  const [volumes, setVolumes] = useState(initial.get('volumes') !== '0')
  const [isolated, setIsolated] = useState(initial.get('isolated') !== '0')
  const [selection, setSelection] = useState(initial.get('node') ?? '')
  const [focused, setFocused] = useState(initial.has('focus'))
  const [matchId, setMatchId] = useState(initial.get('match') ?? '')
  const [restore, setRestore] = useState(initial.has('zoom'))
  const initialZoom = Math.max(0.1, Math.min(MAX_ZOOM, Number(initial.get('zoom')) || 100))
  const [panning, setPanning] = useState(false)
  const dragState = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number; moved: boolean } | null>(null)

  const stacks = useMemo(() => graph.nodes.filter((n) => n.kind === 'stack'), [graph.nodes])
  const selectedStack = stacks.some((n) => n.id === stack) ? stack : ''
  const { visible, results } = useMemo(
    () => filterGraph(graph, { search, stack: selectedStack, volumes, isolated }),
    [graph, search, selectedStack, volumes, isolated]
  )
  const node = useMemo(() => visible.nodes.find((n) => n.id === selection), [visible.nodes, selection])
  const selectedId = node?.id ?? ''
  const displayed = useMemo(
    () => (focused && selectedId ? subset(visible, related(visible.edges, [selectedId])) : visible),
    [visible, focused, selectedId]
  )
  const layout = useMemo(() => layoutGraph(displayed), [displayed])
  const index = Math.max(
    0,
    results.findIndex((n) => n.id === matchId)
  )
  const match = results[index]?.id ?? ''
  const {
    viewport,
    graph: graphRef,
    zoom,
    zoomBy,
    stopZoom,
    fit,
  } = useGraphZoom(layout.width, layout.height, initialZoom)
  const { x, y } = layout.positions.get(selectedId || match) ?? {}
  const pendingSelection = useRef<number | undefined>(undefined)
  useLayoutEffect(() => () => window.clearTimeout(pendingSelection.current), [envId])
  const select = useCallback((id: string, pointer = false) => {
    window.clearTimeout(pendingSelection.current)
    // Opening the side panel moves the node out from under the second click.
    if (pointer) {
      pendingSelection.current = window.setTimeout(() => {
        setRestore(false)
        setSelection(id)
      }, 240)
      return
    }
    setRestore(false)
    setSelection(id)
    if (!id) setFocused(false)
  }, [])
  function resetSelection() {
    select('')
    setMatchId('')
  }
  function step(delta: number) {
    if (!results.length) return
    select('')
    setMatchId(results[(index + delta + results.length) % results.length].id)
  }
  const open = useCallback(
    (target: TopologyNode) => {
      window.clearTimeout(pendingSelection.current)
      const state = new URLSearchParams({
        node: target.id,
        zoom: String(zoom),
        x: String(viewport.current?.scrollLeft ?? 0),
        y: String(viewport.current?.scrollTop ?? 0),
      })
      if (search) state.set('q', search)
      if (match) state.set('match', match)
      if (selectedStack) state.set('stack', selectedStack)
      if (focused) state.set('focus', '1')
      if (!volumes) state.set('volumes', '0')
      if (!isolated) state.set('isolated', '0')
      navigate(
        linkedDetailPath(
          envId,
          resources[target.kind][0],
          target.resource_id,
          environmentPath(envId, 'topology'),
          state
        )
      )
    },
    [envId, focused, isolated, match, navigate, search, selectedStack, viewport, volumes, zoom]
  )
  const currentScale = useEffectEvent(() => zoom / 100)
  useLayoutEffect(() => {
    const el = viewport.current
    if (!el || !layout.width) return
    if (restore) {
      el.scrollLeft = Number(initial.get('x')) || 0
      el.scrollTop = Number(initial.get('y')) || 0
      return
    }
    if (x === undefined || y === undefined) return
    const scale = currentScale()
    el.scrollLeft = Math.max(0, (x + nodeWidth / 2) * scale - el.clientWidth / 2)
    el.scrollTop = Math.max(0, (y + nodeHeight / 2) * scale - el.clientHeight / 2)
  }, [x, y, selectedId, match, focused, layout.width, initial, viewport, restore])

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    stopZoom()
    if (e.button !== 0) return
    if ((e.target as HTMLElement).closest('[role="button"]')) return
    const el = viewport.current
    if (!el) return
    dragState.current = { x: e.clientX, y: e.clientY, scrollLeft: el.scrollLeft, scrollTop: el.scrollTop, moved: false }
    setPanning(true)
    el.setPointerCapture(e.pointerId)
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
    if (!dragState.current.moved && e.type === 'pointerup') select('')
    dragState.current = null
    setPanning(false)
    viewport.current?.releasePointerCapture(e.pointerId)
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
              onClick={() => zoomBy(-10)}
            />
            <Button
              variant="outline"
              className="w-16 text-xs tabular-nums"
              onClick={() => zoomBy(0)}
              aria-label={t('ui.topology.reset')}
              title={t('ui.topology.reset')}
            >
              {zoom}%
            </Button>
            <ToolbarButton
              iconOnly
              icon={ZoomIn}
              label={t('ui.topology.in')}
              disabled={zoom >= MAX_ZOOM}
              onClick={() => zoomBy(10)}
            />
            <ToolbarButton iconOnly icon={Scan} label={t('ui.topology.fit')} disabled={!layout.width} onClick={fit} />
          </ButtonGroup>
        }
        tools={<RefreshButton busy={query.isFetching} onClick={() => void query.refetch()} />}
      >
        <SearchInput
          pageSearch
          className="max-w-60 min-w-32 flex-1"
          placeholder={t('ui.pageSearch.topology')}
          value={search}
          onChange={(value) => {
            resetSelection()
            setSearch(value)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) step(event.shiftKey ? -1 : 1)
          }}
        />
        {results.length > 0 && (
          <div className="flex items-center gap-0.5 text-muted-foreground">
            <span aria-live="polite" className="mr-1 tabular-nums">
              {index + 1}/{results.length}
            </span>
            <Button
              variant="ghost"
              size="icon"
              disabled={results.length < 2}
              aria-label={t('ui.workbench.previous')}
              onClick={() => step(-1)}
            >
              <ChevronUp />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              disabled={results.length < 2}
              aria-label={t('ui.workbench.next')}
              onClick={() => step(1)}
            >
              <ChevronDown />
            </Button>
          </div>
        )}
        <StackPicker
          stacks={stacks}
          value={selectedStack}
          onSelect={(id) => {
            resetSelection()
            setStack(id)
          }}
        />
        <label className="flex cursor-pointer items-center gap-2 text-muted-foreground hover:text-foreground">
          <Switch
            checked={volumes}
            onCheckedChange={(value) => {
              resetSelection()
              setVolumes(value)
            }}
          />
          {t('ui.workspace.tabVolumes')}
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-muted-foreground hover:text-foreground">
          <Switch
            checked={isolated}
            onCheckedChange={(value) => {
              resetSelection()
              setIsolated(value)
            }}
          />
          {t('ui.topology.isolated')}
        </label>
      </PageToolbar>
      <PageContent bleed>
        {query.error && <p className="p-4 text-destructive">{getErrorMessage(query.error)}</p>}
        <div
          className="@container flex min-h-0 flex-1"
          onKeyDown={(event) => {
            if (event.key === 'Escape') select('')
          }}
        >
          <div className="flex min-h-0 min-w-0 flex-1 @max-xl:flex-col">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div
                ref={viewport}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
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
                  'min-h-0 flex-1 overflow-auto bg-background [overflow-anchor:none] ' +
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
                    className="motion-enter mx-auto block max-w-none"
                    ref={graphRef}
                    viewBox={`0 0 ${layout.width} ${layout.height}`}
                    aria-label={t('ui.nav.topology')}
                  >
                    <TopologyGraphView
                      layout={layout}
                      edges={displayed.edges}
                      selected={selectedId}
                      match={match}
                      onSelect={select}
                      onOpen={open}
                    />
                  </svg>
                )}
              </div>

              {visible.nodes.length > 0 && (
                <div className="flex h-9 shrink-0 items-center gap-4 overflow-x-auto border-t bg-background px-4 text-[11px] whitespace-nowrap text-muted-foreground tabular-nums">
                  {legendKinds.map((kind) => {
                    const [, title, Icon, color] = resources[kind]
                    return (
                      <span key={kind} className="inline-flex shrink-0 items-center gap-1.5">
                        <Icon size={14} color={color} aria-hidden />
                        <span>{t(title)}</span>
                        <span className="font-medium text-foreground">{layout.counts[kind]}</span>
                      </span>
                    )
                  })}
                </div>
              )}
            </div>
            {node && (
              <NodeDetails
                key={node.id}
                node={node}
                graph={visible}
                focused={focused}
                onFocus={() => {
                  setRestore(false)
                  setFocused((v) => !v)
                }}
                onSelect={select}
                onClose={() => select('')}
                onOpen={() => open(node)}
              />
            )}
          </div>
        </div>
      </PageContent>
    </PageShell>
  )
}
