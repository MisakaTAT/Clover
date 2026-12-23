import type { TopologyEdge, TopologyGraph, TopologyNode, TopologyNodeKind } from '@/types/app-bindings'

export const kinds = ['stack', 'container', 'network', 'volume'] as const
export type Filters = { search: string; stack: string; volumes: boolean; isolated: boolean }

// Walk upstream and downstream separately. Sharing a network must not pull in another stack.
export function related(edges: TopologyEdge[], seeds: string[]) {
  const result = new Set(seeds)
  for (const direction of ['source', 'target'] as const) {
    const links = new Map<string, string[]>()
    for (const edge of edges) {
      const from = edge[direction]
      const next = links.get(from) ?? []
      next.push(edge[direction === 'source' ? 'target' : 'source'])
      links.set(from, next)
    }
    const pending = new Set(seeds)
    for (const id of pending) {
      for (const next of links.get(id) ?? []) {
        result.add(next)
        pending.add(next)
      }
    }
  }
  return result
}

export function subset(graph: TopologyGraph, ids: Set<string>): TopologyGraph {
  return {
    nodes: graph.nodes.filter((n) => ids.has(n.id)),
    edges: graph.edges.filter((e) => ids.has(e.source) && ids.has(e.target)),
  }
}

export function filterGraph(graph: TopologyGraph, f: Filters) {
  let visible = f.volumes
    ? graph
    : subset(graph, new Set(graph.nodes.filter((n) => n.kind !== 'volume').map((n) => n.id)))
  if (f.stack) visible = subset(visible, related(visible.edges, [f.stack]))
  const query = f.search.trim().toLowerCase()
  const matches = new Set<string>()
  if (query) {
    const nodes = visible.nodes.filter((n) =>
      [n.label, n.resource_id, n.subtitle, n.status].some((v) => v.toLowerCase().includes(query))
    )
    for (const n of nodes) matches.add(n.id)
    for (const e of visible.edges) if (e.label.toLowerCase().includes(query)) matches.add(e.source)
    visible = subset(visible, related(visible.edges, [...matches]))
  }
  if (!f.isolated) visible = subset(visible, new Set(visible.edges.flatMap((e) => [e.source, e.target])))
  return { visible, results: visible.nodes.filter((n) => matches.has(n.id)) }
}

export const nodeWidth = 202
export const nodeHeight = 60
const colGap = 16
const colStride = nodeWidth + colGap
const rowGap = 18
const rowStride = nodeHeight + rowGap
const clusterPadX = 20
const clusterPadY = 18
const clusterGap = 28
const canvasPad = 24

type Position = { x: number; y: number }

interface ClusterBox {
  id: string
  x: number
  y: number
  width: number
  height: number
}

interface IsolatedSection {
  x: number
  y: number
  count: number
}

export interface TopologyLayout {
  horizontal: Set<string>
  nodes: TopologyNode[]
  positions: Map<string, Position>
  clusters: ClusterBox[]
  isolated: IsolatedSection | null
  counts: Record<TopologyNodeKind, number>
  width: number
  height: number
}

interface ComponentLayout {
  id: string
  items: Array<{ node: TopologyNode; x: number; y: number }>
  width: number
  height: number
  horizontal: boolean
  sortKey: string
}

function byName(a: TopologyNode, b: TopologyNode) {
  return a.label.localeCompare(b.label) || a.id.localeCompare(b.id)
}

function layoutComponent(nodes: TopologyNode[], edges: TopologyEdge[]): ComponentLayout {
  const stacks = nodes.filter((n) => n.kind === 'stack').sort(byName)
  const containers = nodes.filter((n) => n.kind === 'container')
  const resources = nodes.filter((n) => n.kind === 'network' || n.kind === 'volume')
  const stackRank = new Map(stacks.map((n, i) => [n.id, i]))
  const owner = new Map<string, number>()
  const children = new Map<string, string[]>()
  const parents = new Map<string, string[]>()
  for (const { source, target } of edges) {
    const rank = stackRank.get(source)
    if (rank !== undefined) owner.set(target, rank)
    const outgoing = children.get(source) ?? []
    outgoing.push(target)
    children.set(source, outgoing)
    const incoming = parents.get(target) ?? []
    incoming.push(source)
    parents.set(target, incoming)
  }
  // Group containers by project and order endpoints by their neighbours' mean position.
  const byStack = (a: TopologyNode, b: TopologyNode) =>
    (owner.get(a.id) ?? stacks.length) - (owner.get(b.id) ?? stacks.length)
  containers.sort((a, b) => byStack(a, b) || byName(a, b))
  const centers = (tier: TopologyNode[], links: Map<string, string[]>, adjacent: TopologyNode[]) => {
    const rank = new Map(adjacent.map((n, i) => [n.id, i]))
    return new Map(
      tier.map((n) => {
        const ids = links.get(n.id) ?? []
        return [n.id, ids.reduce((sum, id) => sum + (rank.get(id) ?? 0), 0) / Math.max(1, ids.length)]
      })
    )
  }
  const orderResources = () => {
    const order = centers(resources, parents, containers)
    resources.sort((a, b) => order.get(a.id)! - order.get(b.id)! || byName(a, b))
  }
  orderResources()
  const order = centers(containers, children, resources)
  containers.sort((a, b) => byStack(a, b) || order.get(a.id)! - order.get(b.id)! || byName(a, b))
  orderResources()

  // Keep connections in the gaps between tiers. Wide groups flow left to right.
  const tiers = [stacks, containers, resources].filter((t) => t.length)
  const breadth = Math.max(...tiers.map((t) => t.length))
  const horizontal = breadth > 4
  const stride = horizontal ? rowStride : colStride
  const depth = horizontal ? nodeWidth + 86 : nodeHeight + 60
  const items: ComponentLayout['items'] = []
  const containerOffset = (breadth - containers.length) / 2
  tiers.forEach((tier, level) => {
    const anchors = tier === containers ? null : centers(tier, tier === stacks ? children : parents, containers)
    let previous = -1
    tier.forEach((node, i) => {
      const ideal = (anchors?.get(node.id) ?? i) + containerOffset
      const slot = Math.max(previous + 1, Math.min(ideal, breadth - tier.length + i))
      previous = slot
      items.push({
        node,
        x: clusterPadX + (horizontal ? level * depth : slot * stride),
        y: clusterPadY + (horizontal ? slot * stride : level * depth),
      })
    })
  })
  const first = tiers[0][0]
  return {
    id: first.id,
    items,
    horizontal,
    width: clusterPadX * 2 + nodeWidth + (horizontal ? (tiers.length - 1) * depth : (breadth - 1) * stride),
    height: clusterPadY * 2 + nodeHeight + (horizontal ? (breadth - 1) * stride : (tiers.length - 1) * depth),
    sortKey: first.label || first.id,
  }
}

export function layoutGraph(graph: TopologyGraph): TopologyLayout {
  const counts: Record<TopologyNodeKind, number> = { stack: 0, container: 0, network: 0, volume: 0 }
  for (const n of graph.nodes) counts[n.kind]++

  const horizontal = new Set<string>()
  const positions = new Map<string, Position>()
  const clusters: ClusterBox[] = []
  const kindOrder = new Map(kinds.map((k, i) => [k, i]))
  const orderedNodes = [...graph.nodes].sort(
    (a, b) => kindOrder.get(a.kind)! - kindOrder.get(b.kind)! || a.label.localeCompare(b.label)
  )

  if (!graph.nodes.length) {
    return { horizontal, nodes: [], positions, clusters, isolated: null, counts, width: 0, height: 0 }
  }

  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]))
  const outgoing = new Map<string, TopologyEdge[]>()
  const adjacency = new Map<string, string[]>()
  for (const e of graph.edges) {
    if (!nodeById.has(e.source) || !nodeById.has(e.target)) continue
    const edges = outgoing.get(e.source) ?? []
    edges.push(e)
    outgoing.set(e.source, edges)
    const a = adjacency.get(e.source) ?? []
    a.push(e.target)
    adjacency.set(e.source, a)
    const b = adjacency.get(e.target) ?? []
    b.push(e.source)
    adjacency.set(e.target, b)
  }

  const isolatedNodes: TopologyNode[] = []
  const visited = new Set<string>()
  const componentLayouts: ComponentLayout[] = []

  for (const n of orderedNodes) {
    if (!adjacency.has(n.id)) {
      isolatedNodes.push(n)
      continue
    }
    if (visited.has(n.id)) continue
    const compIds = new Set<string>([n.id])
    visited.add(n.id)
    for (const id of compIds) {
      for (const next of adjacency.get(id) ?? []) {
        if (!visited.has(next)) {
          visited.add(next)
          compIds.add(next)
        }
      }
    }
    const compNodes = [...compIds].map((id) => nodeById.get(id)!)
    const compEdges = compNodes.flatMap((n) => outgoing.get(n.id) ?? [])
    componentLayouts.push(layoutComponent(compNodes, compEdges))
  }

  // Sort tallest/largest clusters first so shelf rows pack tightly with minimal vertical waste.
  componentLayouts.sort((a, b) => b.height - a.height || b.width - a.width || a.sortKey.localeCompare(b.sortKey))

  let contentWidth = 0
  let contentHeight = 0

  if (componentLayouts.length > 0) {
    const totalArea = componentLayouts.reduce((sum, c) => sum + c.width * c.height, 0)
    const maxCompWidth = Math.max(...componentLayouts.map((c) => c.width))
    const targetWidth = Math.max(maxCompWidth, Math.min(2200, Math.max(1160, Math.ceil(Math.sqrt(totalArea * 1.65)))))

    let cursorX = canvasPad
    let cursorY = canvasPad
    let shelfHeight = 0

    for (const comp of componentLayouts) {
      if (cursorX > canvasPad && cursorX + comp.width > canvasPad + targetWidth) {
        cursorX = canvasPad
        cursorY += shelfHeight + clusterGap
        shelfHeight = 0
      }
      clusters.push({
        id: comp.id,
        x: cursorX,
        y: cursorY,
        width: comp.width,
        height: comp.height,
      })
      for (const item of comp.items) {
        if (comp.horizontal) horizontal.add(item.node.id)
        positions.set(item.node.id, { x: cursorX + item.x, y: cursorY + item.y })
      }
      contentWidth = Math.max(contentWidth, cursorX + comp.width)
      shelfHeight = Math.max(shelfHeight, comp.height)
      cursorX += comp.width + clusterGap
    }
    contentHeight = cursorY + shelfHeight
  }

  let isolated: IsolatedSection | null = null
  if (isolatedNodes.length > 0) {
    const isoTop = contentHeight > 0 ? contentHeight + 36 : canvasPad
    const availableWidth = Math.max(contentWidth - canvasPad, 1184)
    const maxCols = Math.max(4, Math.floor((availableWidth + colGap) / colStride))
    const cols = Math.min(isolatedNodes.length, maxCols)
    const gridTop = isoTop + 26
    isolatedNodes.forEach((n, index) => {
      const r = Math.floor(index / cols)
      const c = index % cols
      positions.set(n.id, { x: canvasPad + c * colStride, y: gridTop + r * rowStride })
    })
    const isoWidth = canvasPad + cols * colStride - colGap
    const isoRows = Math.ceil(isolatedNodes.length / cols)
    contentWidth = Math.max(contentWidth, isoWidth)
    contentHeight = gridTop + isoRows * rowStride - rowGap
    isolated = { x: canvasPad, y: isoTop, count: isolatedNodes.length }
  }

  return {
    horizontal,
    nodes: orderedNodes,
    positions,
    clusters,
    isolated,
    counts,
    width: contentWidth + canvasPad,
    height: contentHeight + canvasPad,
  }
}

export function edgePath(a: Position, b: Position, horizontal = false) {
  if (horizontal) {
    const sx = a.x + nodeWidth
    const sy = a.y + nodeHeight / 2
    const tx = b.x - 4
    const ty = b.y + nodeHeight / 2
    const middle = (sx + tx) / 2
    return `M${sx} ${sy} C${middle} ${sy} ${middle} ${ty} ${tx} ${ty}`
  }
  const sx = a.x + nodeWidth / 2
  const sy = a.y + nodeHeight
  const tx = b.x + nodeWidth / 2
  const ty = b.y - 5
  const dy = Math.max(24, Math.min(120, Math.abs(ty - sy) * 0.45))
  return `M${sx} ${sy} C${sx} ${sy + dy} ${tx} ${ty - dy} ${tx} ${ty}`
}
