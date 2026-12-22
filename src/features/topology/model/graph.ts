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

function subset(graph: TopologyGraph, ids: Set<string>): TopologyGraph {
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
  if (query) {
    const matches = visible.nodes
      .filter((n) => [n.label, n.resource_id, n.subtitle, n.status].some((v) => v.toLowerCase().includes(query)))
      .map((n) => n.id)
    for (const e of visible.edges) if (e.label.toLowerCase().includes(query)) matches.push(e.source)
    visible = subset(visible, related(visible.edges, matches))
  }
  if (!f.isolated) visible = subset(visible, new Set(visible.edges.flatMap((e) => [e.source, e.target])))
  return visible
}

export const nodeWidth = 184
export const nodeHeight = 54
const colGap = 16
const colStride = nodeWidth + colGap
const rowGap = 18
const rowStride = nodeHeight + rowGap
const tierGap = 64
const resourceGap = 36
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
  nodeCount: number
}

interface IsolatedSection {
  x: number
  y: number
  count: number
}

interface TopologyLayout {
  nodes: TopologyNode[]
  positions: Map<string, Position>
  clusters: ClusterBox[]
  isolated: IsolatedSection | null
  counts: Record<TopologyNodeKind, number>
  width: number
  height: number
}

interface BandLayout {
  items: Array<{ node: TopologyNode; x: number; y: number }>
  width: number
  height: number
}

function bandCols(count: number, maxCols: number) {
  if (count <= 0) return 0
  if (count <= Math.min(6, maxCols)) return count
  return Math.min(maxCols, Math.max(4, Math.ceil(Math.sqrt(count * 1.8))))
}

function wrapBand(nodes: TopologyNode[], maxCols: number): BandLayout {
  if (!nodes.length) return { items: [], width: 0, height: 0 }
  const cols = Math.max(1, Math.min(nodes.length, maxCols))
  const rows = Math.ceil(nodes.length / cols)
  const width = cols * colStride - colGap
  const height = rows * rowStride - rowGap
  const items = nodes.map((node, index) => {
    const r = Math.floor(index / cols)
    const c = index % cols
    const rowCount = r === rows - 1 ? nodes.length - r * cols : cols
    const rowWidth = rowCount * colStride - colGap
    const offsetX = (width - rowWidth) / 2
    return { node, x: offsetX + c * colStride, y: r * rowStride }
  })
  return { items, width, height }
}

interface ComponentLayout {
  id: string
  items: Array<{ node: TopologyNode; x: number; y: number }>
  width: number
  height: number
  nodeCount: number
  sortKey: string
}

function layoutComponent(compNodes: TopologyNode[], compEdges: TopologyEdge[]): ComponentLayout {
  const byId = new Map(compNodes.map((n) => [n.id, n]))
  const stacks = compNodes.filter((n) => n.kind === 'stack').sort((a, b) => a.label.localeCompare(b.label))
  const containers = compNodes.filter((n) => n.kind === 'container')
  const networks = compNodes.filter((n) => n.kind === 'network')
  const volumes = compNodes.filter((n) => n.kind === 'volume')

  const parentsOf = new Map<string, string[]>()
  const childrenOf = new Map<string, string[]>()
  for (const e of compEdges) {
    const p = parentsOf.get(e.target) ?? []
    p.push(e.source)
    parentsOf.set(e.target, p)
    const c = childrenOf.get(e.source) ?? []
    c.push(e.target)
    childrenOf.set(e.source, c)
  }

  const stackRank = new Map(stacks.map((n, i) => [n.id, i]))
  containers.sort((a, b) => {
    const aStack = (parentsOf.get(a.id) ?? []).find((id) => stackRank.has(id))
    const bStack = (parentsOf.get(b.id) ?? []).find((id) => stackRank.has(id))
    const ra = aStack != null ? stackRank.get(aStack)! : stacks.length
    const rb = bStack != null ? stackRank.get(bStack)! : stacks.length
    if (ra !== rb) return ra - rb
    const aNet = (childrenOf.get(a.id) ?? []).find((id) => byId.get(id)?.kind === 'network') ?? ''
    const bNet = (childrenOf.get(b.id) ?? []).find((id) => byId.get(id)?.kind === 'network') ?? ''
    const netCmp = (byId.get(aNet)?.label ?? '').localeCompare(byId.get(bNet)?.label ?? '')
    if (netCmp !== 0) return netCmp
    return a.label.localeCompare(b.label)
  })

  const containerIndex = new Map(containers.map((n, i) => [n.id, i]))
  const barycenter = (node: TopologyNode) => {
    const parents = parentsOf.get(node.id) ?? []
    const ranks = parents.map((id) => containerIndex.get(id)).filter((v): v is number => v != null)
    if (!ranks.length) return Number.MAX_SAFE_INTEGER
    return ranks.reduce((sum, v) => sum + v, 0) / ranks.length
  }
  networks.sort((a, b) => barycenter(a) - barycenter(b) || a.label.localeCompare(b.label))
  volumes.sort((a, b) => barycenter(a) - barycenter(b) || a.label.localeCompare(b.label))

  const containerCap = containers.length > 64 ? 10 : 8
  const stackBand = wrapBand(stacks, bandCols(stacks.length, 8))
  const containerBand = wrapBand(containers, bandCols(containers.length, containerCap))

  let resourceBand: BandLayout = { items: [], width: 0, height: 0 }
  if (networks.length && volumes.length) {
    const totalRes = networks.length + volumes.length
    let netCols: number
    let volCols: number
    if (totalRes <= 8) {
      netCols = networks.length
      volCols = volumes.length
    } else {
      const budget = totalRes > 48 ? 10 : 8
      const netShare = Math.sqrt(networks.length) / (Math.sqrt(networks.length) + Math.sqrt(volumes.length))
      netCols = Math.max(2, Math.min(networks.length, Math.round(budget * netShare)))
      volCols = Math.max(2, Math.min(volumes.length, budget - netCols))
    }
    const netBand = wrapBand(networks, netCols)
    const volBand = wrapBand(volumes, volCols)
    resourceBand = {
      items: [...netBand.items, ...volBand.items.map((item) => ({ ...item, x: item.x + netBand.width + resourceGap }))],
      width: netBand.width + resourceGap + volBand.width,
      height: Math.max(netBand.height, volBand.height),
    }
  } else if (networks.length) {
    resourceBand = wrapBand(networks, bandCols(networks.length, 8))
  } else if (volumes.length) {
    resourceBand = wrapBand(volumes, bandCols(volumes.length, 8))
  }

  const tiers = [stackBand, containerBand, resourceBand].filter((b) => b.items.length > 0)
  const innerWidth = Math.max(nodeWidth, ...tiers.map((t) => t.width))
  const items: Array<{ node: TopologyNode; x: number; y: number }> = []
  let cursorY = clusterPadY
  tiers.forEach((tier, idx) => {
    if (idx > 0) cursorY += tierGap
    const offsetX = clusterPadX + (innerWidth - tier.width) / 2
    for (const item of tier.items) {
      items.push({ node: item.node, x: offsetX + item.x, y: cursorY + item.y })
    }
    cursorY += tier.height
  })

  const first = stacks[0] ?? containers[0] ?? networks[0] ?? volumes[0]
  return {
    id: first.id,
    items,
    width: innerWidth + clusterPadX * 2,
    height: cursorY + clusterPadY,
    nodeCount: compNodes.length,
    sortKey: first.label || first.id,
  }
}

export function layoutGraph(graph: TopologyGraph): TopologyLayout {
  const counts: Record<TopologyNodeKind, number> = { stack: 0, container: 0, network: 0, volume: 0 }
  for (const n of graph.nodes) counts[n.kind]++

  const positions = new Map<string, Position>()
  const clusters: ClusterBox[] = []
  const kindOrder = new Map(kinds.map((k, i) => [k, i]))
  const orderedNodes = [...graph.nodes].sort(
    (a, b) => kindOrder.get(a.kind)! - kindOrder.get(b.kind)! || a.label.localeCompare(b.label)
  )

  if (!graph.nodes.length) {
    return { nodes: [], positions, clusters, isolated: null, counts, width: 0, height: 0 }
  }

  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]))
  const adjacency = new Map<string, string[]>()
  for (const e of graph.edges) {
    if (!nodeById.has(e.source) || !nodeById.has(e.target)) continue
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
    const compEdges = graph.edges.filter((e) => compIds.has(e.source) && compIds.has(e.target))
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
        nodeCount: comp.nodeCount,
      })
      for (const item of comp.items) {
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
    nodes: orderedNodes,
    positions,
    clusters,
    isolated,
    counts,
    width: contentWidth + canvasPad,
    height: contentHeight + canvasPad,
  }
}

export function edgePath(a: Position, b: Position) {
  const sx = a.x + nodeWidth / 2
  const sy = a.y + nodeHeight
  const tx = b.x + nodeWidth / 2
  const ty = b.y - 5
  const dy = Math.max(24, Math.min(120, Math.abs(ty - sy) * 0.45))
  return `M${sx} ${sy} C${sx} ${sy + dy} ${tx} ${ty - dy} ${tx} ${ty}`
}

export function edgeLabelPoint(a: Position, b: Position): Position {
  return {
    x: (a.x + b.x + nodeWidth) / 2,
    y: (a.y + nodeHeight + b.y) / 2,
  }
}
