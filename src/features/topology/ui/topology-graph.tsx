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

const NODE_TEXT_X = 54
const NODE_TEXT_WIDTH = nodeWidth - 66

function charWidth(code: number, base: number) {
  // Approximate CJK / fullwidth glyphs as ~1.65x Latin character width.
  if (code >= 0x2e80 && code <= 0x9fff) return base * 1.65
  if (code >= 0xac00 && code <= 0xd7af) return base * 1.65
  if (code >= 0xff00 && code <= 0xffef) return base * 1.65
  return base
}

function estimateTextWidth(text: string, base: number) {
  let width = 0
  for (let i = 0; i < text.length; i++) width += charWidth(text.charCodeAt(i), base)
  return width
}

function truncateSvgText(text: string, maxPx: number, base: number) {
  if (maxPx <= base * 2) return ''
  let width = 0
  for (let i = 0; i < text.length; i++) {
    const next = width + charWidth(text.charCodeAt(i), base)
    if (next > maxPx) {
      let end = i
      while (end > 0 && width + base > maxPx) {
        end--
        width -= charWidth(text.charCodeAt(end), base)
      }
      return text.slice(0, end).trimEnd() + '…'
    }
    width = next
  }
  return text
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
  hovered: boolean
  selected: boolean
  match: boolean
  onHover: (id: string) => void
}

const GraphNode = memo(function GraphNode({
  node,
  position,
  addresses,
  active,
  hovered,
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
  const primarySub = node.subtitle || node.status || t(title)
  const trailingStatus = node.subtitle && node.status ? node.status : ''
  const nameText = truncateSvgText(name, NODE_TEXT_WIDTH, 7.2)
  const statusText = trailingStatus ? truncateSvgText(trailingStatus, NODE_TEXT_WIDTH * 0.48, 6.2) : ''
  const subMaxWidth = statusText
    ? Math.max(24, NODE_TEXT_WIDTH - estimateTextWidth(statusText, 6.2) - 8)
    : NODE_TEXT_WIDTH
  const subCharBase = node.kind === 'container' && node.subtitle ? 6.6 : 6.2
  const subText = truncateSvgText(primarySub, subMaxWidth, subCharBase)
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
        stroke={selected || match || hovered ? color : 'var(--border)'}
        strokeWidth={selected || match ? 2 : hovered ? 1.5 : 1}
        className="motion-safe:transition-colors"
      />
      {(selected || match || hovered) && (
        <rect
          width={nodeWidth}
          height={nodeHeight}
          rx={10}
          fill={color}
          opacity={selected || match ? 0.08 : 0.04}
          className="pointer-events-none"
        />
      )}
      <rect x={12} y={14} width={32} height={32} rx={8} fill={color} opacity={0.12} />
      <Icon x={19} y={21} size={18} color={color} />
      {node.kind === 'container' && node.status && (
        <circle cx={42} cy={44} r={4.5} fill={containerStatusColor(node.status)} stroke="var(--card)" strokeWidth={2} />
      )}
      <g clipPath="url(#topology-node-text)" className="pointer-events-none select-none">
        <text x={NODE_TEXT_X} y={26} className="fill-foreground text-xs font-semibold">
          {nameText}
        </text>
        <text
          x={NODE_TEXT_X}
          y={43}
          className={
            node.kind === 'container' && node.subtitle
              ? 'fill-muted-foreground font-mono text-2xs'
              : 'fill-muted-foreground text-2xs'
          }
        >
          {subText}
        </text>
        {statusText && (
          <text x={NODE_TEXT_X + NODE_TEXT_WIDTH} y={43} textAnchor="end" className="fill-foreground/80 text-2xs">
            {statusText}
          </text>
        )}
      </g>
    </g>
  )
})

function renderEdge(edge: TopologyEdge & { d: string }, index: number) {
  return (
    <path key={index} d={edge.d} markerEnd="url(#edge-arrow)">
      {edge.label && <title>{edge.label}</title>}
    </path>
  )
}

interface Props extends NodeActions {
  layout: TopologyLayout
  edges: TopologyEdge[]
  selected: string
  match: string
  panning?: boolean
}

export const TopologyGraphView = memo(function TopologyGraphView({
  layout,
  edges,
  selected,
  match,
  panning = false,
  onSelect,
  onOpen,
}: Props) {
  const { t } = useTranslation()
  const [hover, setHover] = useState('')
  const activeHover = !panning && layout.positions.has(hover) ? hover : ''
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
  const selectedFocus = useMemo(() => (selected ? related(edges, [selected]) : null), [edges, selected])
  const edgeFocus = useMemo(
    () => selectedFocus ?? (activeHover ? related(edges, [activeHover]) : null),
    [edges, selectedFocus, activeHover]
  )
  const paths = useMemo(
    () =>
      edges.flatMap((edge) => {
        const a = layout.positions.get(edge.source)
        const b = layout.positions.get(edge.target)
        return a && b ? [{ ...edge, d: edgePath(a, b, layout.horizontal.has(edge.source)) }] : []
      }),
    [edges, layout]
  )
  const base = useMemo(() => paths.map(renderEdge), [paths])
  return (
    <>
      <defs>
        <marker id="edge-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
          <path d="M0 0 L6 3 L0 6 Z" fill="context-stroke" />
        </marker>
        <clipPath id="topology-node-text">
          <rect x={NODE_TEXT_X} y={0} width={NODE_TEXT_WIDTH} height={nodeHeight} />
        </clipPath>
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
        opacity={selectedFocus ? 0.1 : edges.length > 40 ? 0.32 : 0.5}
        className="motion-safe:transition-opacity"
      >
        {base}
      </g>
      {edgeFocus && (
        <g
          data-topology-highlight=""
          fill="none"
          stroke="var(--primary)"
          strokeWidth={1.8}
          className="pointer-events-none"
        >
          {paths.map((edge, i) => edgeFocus.has(edge.source) && edgeFocus.has(edge.target) && renderEdge(edge, i))}
        </g>
      )}
      {layout.nodes.map((n) => (
        <GraphNode
          key={n.id}
          node={n}
          addresses={addresses.get(n.id)}
          position={layout.positions.get(n.id)!}
          active={!selectedFocus || selectedFocus.has(n.id)}
          hovered={activeHover === n.id}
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
