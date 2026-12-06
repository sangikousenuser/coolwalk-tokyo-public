import { describe, expect, it } from 'vitest'
import { shortestPath, yenKShortestPaths, type WalkingGraph } from '../shared/graph'

const graph: WalkingGraph = {
  A: [{ to: 'B', distance: 4 }, { to: 'C', distance: 5 }, { to: 'D', distance: 8 }],
  B: [{ to: 'E', distance: 5 }],
  C: [{ to: 'E', distance: 5 }],
  D: [{ to: 'E', distance: 4 }],
  E: [],
}

describe('walking graph routing', () => {
  it('finds the shortest route', () => {
    expect(shortestPath(graph, 'A', 'E')).toEqual({ nodes: ['A', 'B', 'E'], distance: 9 })
  })

  it('generates distinct alternatives in distance order', () => {
    const routes = yenKShortestPaths(graph, 'A', 'E', 3)
    expect(routes.map(route => route.nodes.join(''))).toEqual(['ABE', 'ACE', 'ADE'])
    expect(routes.map(route => route.distance)).toEqual([9, 10, 12])
  })
})
