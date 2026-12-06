import { describe, expect, it } from 'vitest'
import { createDemoRouteResponse } from '../shared/demo-routes'

describe('Shinjuku demo route response', () => {
  it('matches the hackathon comparison at 14:30', () => {
    const response = createDemoRouteResponse('2026-08-14T14:30:00+09:00')
    expect(response.shortestRoute.summary.distanceMeters).toBe(920)
    expect(response.shortestRoute.summary.shadeRatio).toBeCloseTo(0.42)
    expect(response.coolWalkRoute.summary.distanceMeters).toBe(1060)
    expect(response.coolWalkRoute.summary.shadeRatio).toBeCloseTo(0.68)
    expect(response.coolWalkRoute.summary.distanceMeters).toBeLessThanOrEqual(920 * 1.2)
    expect(response.shadows.features.length).toBeGreaterThan(0)
  })

  it('changes the selected route geometry when afternoon shadows move', () => {
    const early = createDemoRouteResponse('2026-08-14T14:30:00+09:00')
    const late = createDemoRouteResponse('2026-08-14T17:00:00+09:00')
    expect(late.coolWalkRoute.geometry).not.toEqual(early.coolWalkRoute.geometry)
    expect(late.shadows).not.toEqual(early.shadows)
  })
})
