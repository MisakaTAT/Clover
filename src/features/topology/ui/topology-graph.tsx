import { memo, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { edgePath, nodeHeight, nodeWidth, related, type TopologyLayout } from '@/features/topology/model/graph'
import type { TopologyEdge, TopologyNode } from '@/types/app-bindings'
import { resources } from '@/features/topology/ui/resources'

function containerStatusColor(status: string) {
  const s = status.toLowerCase()
  if (s === 'running') return 'var(--chart-3)'
  if (s === 'restarting' || s === 'paused') return 'var(--chart-4)'
  if (s === 'dead') return 'var(--destructive)'
  return 'var(--muted-foreground)'
}

interface NodeActions {
  onSelect: (id: string, pointer?: boolean) => void
  onOpen: (node: TopologyNode) => void
}

interface NodeProps extends NodeActions {
  node: TopologyNode
  position: { x: number; y: number }
  addresses?: string[]
  active: boolean
  selected: boolean
  match: boolean
  onHover: (id: string) => void
}

const GraphNode = memo(function GraphNode({
  node,
  position,
  addresses,
  active,
  selected,
  match,
  onSelect,
  onOpen,
  onHover,
}: NodeProps) {
  const { t } = useTranslation()
  const [, title, Icon, color] = resources[node.kind]
  const meta = [node.status, node.subtitle].filter(Boolean).join('\n') || t(title)
  const name = node.label || node.resource_id
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={t(title) + ' · ' + name}
      aria-pressed={selected}
      transform={'translate(' + position.x + ' ' + position.y + ')'}
      className="cursor-pointer outline-none motion-safe:transition-opacity [&:focus-visible>rect:first-of-type]:stroke-ring"
      opacity={active ? 1 : 0.32}
      onMouseEnter={() => onHover(node.id)}
      onMouseLeave={() => onHover('')}
      onFocus={() => onHover(node.id)}
      onBlur={() => onHover('')}
      onClick={(event) => onSelect(node.id, event.detail > 0)}
      onDoubleClick={() => onOpen(node)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect(node.id)
        }
      }}
    >
      <title>{[name, meta, ...(addresses ?? [])].join('\n')}</title>
      <rect
        width={nodeWidth}
        height={nodeHeight}
        rx={10}
        fill="var(--card)"
        stroke={selected || match ? color : 'var(--border)'}
        strokeWidth={selected || match ? 2 : 1}
      />
      {(selected || match) && <rect width={nodeWidth} height={nodeHeight} rx={10} fill={color} opacity={0.08} />}
      <rect x={12} y={14} width={32} height={32} rx={8} fill={color} opacity={0.12} />
      <Icon x={19} y={21} size={18} color={color} />
      {node.kind === 'container' && node.status && (
        <circle cx={42} cy={44} r={4.5} fill={containerStatusColor(node.status)} stroke="var(--card)" strokeWidth={2} />
      )}
      <foreignObject x={54} y={0} width={nodeWidth - 66} height={nodeHeight} className="pointer-events-none">
        <div className="flex h-full flex-col justify-center gap-0.5">
          <div className="truncate text-xs font-semibold text-foreground">{name}</div>
          <div className="flex items-baseline justify-between gap-2 text-[11px] text-muted-foreground">
            <span className="truncate">{node.subtitle || node.status || t(title)}</span>
            {node.subtitle && node.status && (
              <span className="max-w-1/2 shrink-0 truncate text-foreground/80">{node.status}</span>
            )}
          </div>
        </div>
      </foreignObject>
    </g>
  )
})

interface Props extends NodeActions {
  layout: TopologyLayout
  edges: TopologyEdge[]
  selected: string
  match: string
}

export const TopologyGraphView = memo(function TopologyGraphView({
  layout,
  edges,
  selected,
  match,
  onSelect,
  onOpen,
}: Props) {
  const { t } = useTranslation()
  const [hover, setHover] = useState('')
  const anchor = selected || (layout.positions.has(hover) ? hover : '')
  const addresses = useMemo(() => {
    const labels = new Map<string, string[]>()
    for (const edge of edges) {
      if (!edge.label) continue
      for (const id of [edge.source, edge.target]) {
        const list = labels.get(id) ?? []
        list.push(edge.label)
        labels.set(id, list)
      }
    }
    return labels
  }, [edges])
  const focus = useMemo(() => (anchor ? related(edges, [anchor]) : null), [edges, anchor])
  const paths = useMemo(
    () =>
      edges.flatMap((edge) => {
        const a = layout.positions.get(edge.source)
        const b = layout.positions.get(edge.target)
        return a && b ? [{ ...edge, d: edgePath(a, b, layout.horizontal.has(edge.source)) }] : []
      }),
    [edges, layout]
  )
  const base = useMemo(
    () =>
      paths.map((edge, i) => (
        <path key={i} d={edge.d} markerEnd="url(#edge-arrow)">
          {edge.label && <title>{edge.label}</title>}
        </path>
      )),
    [paths]
  )
  return (
    <>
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
            {t('ui.topology.isolated')}
            <tspan dx={6} className="fill-foreground tabular-nums">
              {layout.isolated.count}
            </tspan>
          </text>
        </g>
      )}

      <g
        fill="none"
        stroke="var(--muted-foreground)"
        strokeWidth={1.25}
        opacity={focus ? 0.1 : edges.length > 40 ? 0.32 : 0.5}
      >
        {base}
      </g>
      {focus && (
        <g fill="none" stroke="var(--primary)" strokeWidth={1.8}>
          {paths.map(
            (e, i) =>
              focus.has(e.source) &&
              focus.has(e.target) && (
                <path key={i} d={e.d} markerEnd="url(#edge-arrow)">
                  {e.label && <title>{e.label}</title>}
                </path>
              )
          )}
        </g>
      )}
      {layout.nodes.map((n) => (
        <GraphNode
          key={n.id}
          node={n}
          addresses={addresses.get(n.id)}
          position={layout.positions.get(n.id)!}
          active={!focus || focus.has(n.id)}
          selected={selected === n.id}
          match={n.id === match}
          onSelect={onSelect}
          onOpen={onOpen}
          onHover={setHover}
        />
      ))}
    </>
  )
})
