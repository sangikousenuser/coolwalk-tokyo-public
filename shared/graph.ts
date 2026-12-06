export interface GraphEdge {
  to: string
  distance: number
}

export type WalkingGraph = Record<string, GraphEdge[]>

export interface GraphPath {
  nodes: string[]
  distance: number
}

interface QueueItem {
  node: string
  priority: number
}

function edgeKey(from: string, to: string): string {
  return `${from}→${to}`
}

function pathDistance(graph: WalkingGraph, nodes: string[]): number {
  let total = 0
  for (let index = 0; index < nodes.length - 1; index += 1) {
    const from = nodes[index]
    const to = nodes[index + 1]
    if (!from || !to) return Number.POSITIVE_INFINITY
    const edge = graph[from]?.find(candidate => candidate.to === to)
    if (!edge) return Number.POSITIVE_INFINITY
    total += edge.distance
  }
  return total
}

export function shortestPath(
  graph: WalkingGraph,
  start: string,
  goal: string,
  heuristic: (node: string) => number = () => 0,
  bannedEdges: Set<string> = new Set(),
  bannedNodes: Set<string> = new Set(),
): GraphPath | undefined {
  const queue: QueueItem[] = [{ node: start, priority: heuristic(start) }]
  const distance = new Map<string, number>([[start, 0]])
  const parent = new Map<string, string>()

  while (queue.length > 0) {
    queue.sort((a, b) => a.priority - b.priority)
    const current = queue.shift()
    if (!current) break
    if (current.node === goal) {
      const nodes = [goal]
      let cursor = goal
      while (parent.has(cursor)) {
        cursor = parent.get(cursor) as string
        nodes.unshift(cursor)
      }
      return { nodes, distance: distance.get(goal) ?? 0 }
    }
    for (const edge of graph[current.node] ?? []) {
      if (bannedNodes.has(edge.to) || bannedEdges.has(edgeKey(current.node, edge.to))) continue
      const nextDistance = (distance.get(current.node) ?? Number.POSITIVE_INFINITY) + edge.distance
      if (nextDistance >= (distance.get(edge.to) ?? Number.POSITIVE_INFINITY)) continue
      distance.set(edge.to, nextDistance)
      parent.set(edge.to, current.node)
      queue.push({ node: edge.to, priority: nextDistance + heuristic(edge.to) })
    }
  }
  return undefined
}

function startsWithPath(route: string[], root: string[]): boolean {
  return root.every((node, index) => route[index] === node)
}

export function yenKShortestPaths(graph: WalkingGraph, start: string, goal: string, limit = 10): GraphPath[] {
  const first = shortestPath(graph, start, goal)
  if (!first) return []
  const accepted: GraphPath[] = [first]
  const candidates = new Map<string, GraphPath>()

  for (let routeIndex = 1; routeIndex < limit; routeIndex += 1) {
    const previous = accepted[routeIndex - 1]
    if (!previous) break
    for (let spurIndex = 0; spurIndex < previous.nodes.length - 1; spurIndex += 1) {
      const spurNode = previous.nodes[spurIndex]
      if (!spurNode) continue
      const rootPath = previous.nodes.slice(0, spurIndex + 1)
      const bannedEdges = new Set<string>()
      for (const route of accepted) {
        if (startsWithPath(route.nodes, rootPath)) {
          const from = route.nodes[spurIndex]
          const to = route.nodes[spurIndex + 1]
          if (from && to) bannedEdges.add(edgeKey(from, to))
        }
      }
      const bannedNodes = new Set(rootPath.slice(0, -1))
      const spurPath = shortestPath(graph, spurNode, goal, () => 0, bannedEdges, bannedNodes)
      if (!spurPath) continue
      const totalNodes = [...rootPath.slice(0, -1), ...spurPath.nodes]
      const key = totalNodes.join('→')
      candidates.set(key, { nodes: totalNodes, distance: pathDistance(graph, totalNodes) })
    }
    const next = [...candidates.values()].sort((a, b) => a.distance - b.distance)[0]
    if (!next) break
    candidates.delete(next.nodes.join('→'))
    accepted.push(next)
  }
  return accepted
}
