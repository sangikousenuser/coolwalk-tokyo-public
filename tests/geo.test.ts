import { describe, expect, it } from 'vitest'
import { classifyTurn, matchPointToRoute, shadowPolygon } from '../shared/geo'
import type { Coordinate } from '../shared/types'

describe('navigation geometry', () => {
  it('map-matches a GPS point and returns route progress', () => {
    const route: Coordinate[] = [[139.70, 35.69], [139.695, 35.69], [139.69, 35.69]]
    const match = matchPointToRoute([139.695, 35.6901], route)
    expect(match.distanceToRoute).toBeLessThan(12)
    expect(match.traveledDistance).toBeGreaterThan(400)
    expect(match.segmentIndex).toBe(0)
  })

  it('classifies left and right turns from bearing changes', () => {
    expect(classifyTurn([0, -1], [0, 0], [1, 0])).toBe('right')
    expect(classifyTurn([0, -1], [0, 0], [-1, 0])).toBe('left')
  })

  it('projects a daytime building footprint into a closed shadow polygon', () => {
    const footprint: Coordinate[] = [[139.69, 35.69], [139.6901, 35.69], [139.6901, 35.6901], [139.69, 35.6901], [139.69, 35.69]]
    const shadow = shadowPolygon(footprint, 30, 45, 220)
    expect(shadow.length).toBeGreaterThan(4)
    expect(shadow[0]).toEqual(shadow.at(-1))
    expect(shadowPolygon(footprint, 30, -5, 220)).toEqual([])
  })
})
