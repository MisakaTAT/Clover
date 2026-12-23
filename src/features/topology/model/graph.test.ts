import { it, expect } from 'vitest'
import type { TopologyGraph, TopologyNodeKind } from '@/types/app-bindings'
import {
  related,
  filterGraph,
  layoutGraph,
  edgePath,
  nodeWidth,
  nodeHeight,
  type Filters,
} from '@/features/topology/model/graph'

const node = (kind: TopologyNodeKind, id: string) => ({
  kind,
  id,
  label: id,
  resource_id: id,
  status: '',
  subtitle: '',
})
const edge = (source: string, target: string, label = '') => ({ source, target, kind: '', label })
const graph: TopologyGraph = {
  nodes: [
    node('stack', 'shop'),
    node('stack', 'blog'),
    node('container', 'api'),
    node('container', 'cms'),
    node('network', 'bridge'),
    node('volume', 'data'),
    node('network', 'empty'),
  ],
  edges: [
    edge('shop', 'api'),
    edge('blog', 'cms'),
    edge('api', 'bridge', '10.5.0.2'),
    edge('cms', 'bridge'),
    edge('api', 'data'),
  ],
}
const filter = (opts: Partial<Filters>) =>
  filterGraph(graph, { stack: '', search: '', volumes: true, isolated: true, ...opts }).visible

it('keeps a stack and its descendants without siblings on a shared network', () => {
  const g = filter({ stack: 'shop' })
  expect(g.nodes.map((n) => n.id)).toEqual(['shop', 'api', 'bridge', 'data'])
  expect(g.edges).toHaveLength(3)
  expect(filter({ stack: 'blog', search: 'API' }).nodes).toHaveLength(0)
  expect(filter({ search: '10.5.0.2' })).toEqual(g)
})

it('removes isolated nodes and dangling edges after hiding volumes', () => {
  const g = filter({ isolated: false, volumes: false })
  expect(g.nodes.map((n) => n.id)).toEqual(['shop', 'blog', 'api', 'cms', 'bridge'])
  expect(g.edges).toHaveLength(4)
})

it('highlights ancestors and descendants without traversing back through a hub', () => {
  expect(related(graph.edges, ['api'])).toEqual(new Set(['api', 'shop', 'bridge', 'data']))
  expect(related(graph.edges, ['bridge'])).toEqual(new Set(['bridge', 'api', 'cms', 'shop', 'blog']))
})

it('lays out tiers horizontally, places networks and volumes side-by-side, and isolates orphans below', () => {
  const layout = layoutGraph(graph)
  const pos = (id: string) => layout.positions.get(id)!
  // Horizontal sibling placement within the same tier (not stacked vertically)
  expect(pos('api').y).toBe(pos('cms').y)
  expect(Math.abs(pos('api').x - pos('cms').x)).toBeGreaterThan(nodeWidth)
  // Networks and volumes sit side-by-side on the bottom tier of the cluster
  expect(pos('bridge').y).toBe(pos('data').y)
  expect(pos('data').x).toBeGreaterThan(pos('bridge').x + nodeWidth)
  // Every edge flows strictly top-to-bottom
  for (const e of graph.edges) {
    expect(pos(e.source).y + nodeHeight).toBeLessThan(pos(e.target).y)
  }
  expect(edgePath(pos('api'), pos('data'))).toContain(' C')
  // Isolated nodes live in a separate bottom section
  expect(layout.isolated?.count).toBe(1)
  expect(pos('empty').y).toBeGreaterThan(pos('bridge').y + nodeHeight)
  expect(layoutGraph(filter({ volumes: false })).width).toBeLessThanOrEqual(layout.width)
})

it('packs many independent stacks and containers into a wide 2D grid without overlapping nodes', () => {
  const nodes = []
  const edges = []
  // 8 independent stacks × 3 containers each + 20 isolated volumes
  for (let s = 0; s < 8; s++) {
    nodes.push(node('stack', `stack-${s}`))
    nodes.push(node('network', `net-${s}`))
    for (let c = 0; c < 3; c++) {
      const cid = `c-${s}-${c}`
      nodes.push(node('container', cid))
      edges.push(edge(`stack-${s}`, cid))
      edges.push(edge(cid, `net-${s}`))
    }
  }
  for (let v = 0; v < 20; v++) nodes.push(node('volume', `vol-${v}`))

  const layout = layoutGraph({ nodes, edges })
  expect(layout.clusters).toHaveLength(8)
  expect(layout.isolated?.count).toBe(20)
  // Must use horizontal 2D packing instead of a single tall vertical column
  expect(layout.width).toBeGreaterThan(1100)
  expect(layout.height).toBeLessThan(layout.width * 1.4)

  // Verify zero pairwise node overlap
  const boxes = layout.nodes.map((n) => ({ id: n.id, ...layout.positions.get(n.id)! }))
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      const overlap = a.x < b.x + nodeWidth && a.x + nodeWidth > b.x && a.y < b.y + nodeHeight && a.y + nodeHeight > b.y
      expect(overlap, `${a.id} overlaps ${b.id}`).toBe(false)
    }
  }
})

it('routes a large shared network between columns without wrapping the containers', () => {
  const containers = Array.from({ length: 80 }, (_, i) => node('container', 'worker-' + i))
  const nodes = [node('stack', 'shop'), ...containers, node('network', 'shared')]
  const edges = containers.flatMap((n) => [edge('shop', n.id), edge(n.id, 'shared')])
  const layout = layoutGraph({ nodes, edges })
  const positions = containers.map((n) => layout.positions.get(n.id)!).sort((a, b) => a.y - b.y)
  expect(new Set(positions.map((p) => p.x)).size).toBe(1)
  for (let i = 1; i < positions.length; i++) expect(positions[i].y - positions[i - 1].y).toBeGreaterThan(nodeHeight)
  for (const e of edges) {
    const a = layout.positions.get(e.source)!
    const b = layout.positions.get(e.target)!
    expect(layout.horizontal.has(e.source)).toBe(true)
    expect(a.x + nodeWidth).toBeLessThan(b.x)
    expect(edgePath(a, b, true)).toContain(' C')
  }
})

it('keeps IP search hits distinct from their connected resources', () => {
  const { results, visible } = filterGraph(graph, { search: '10.5.0.2', stack: '', volumes: true, isolated: true })
  expect(results.map((n) => n.id)).toEqual(['api'])
  expect(visible.nodes.map((n) => n.id)).toEqual(['shop', 'api', 'bridge', 'data'])
})
