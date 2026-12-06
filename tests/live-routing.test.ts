import { describe, expect, it } from 'vitest'
import { createLiveRouteResponse, decodePolyline6, sampleRouteGeometry } from '../shared/live-routing'
import type { Coordinate, LiveRouteCandidate } from '../shared/types'

describe('live arbitrary-location routing', () => {
  it('decodes Valhalla polyline6 geometry', () => {
    expect(decodePolyline6('_gjaRo~dtX_pR~oR')).toHaveLength(2)
  })

  it('samples route geometry at approximately five metres', () => {
    const samples = sampleRouteGeometry([[139.7, 35.69], [139.701, 35.69]])
    expect(samples.length).toBeGreaterThan(10)
    expect(Math.max(...samples.map(sample => sample.distance))).toBeLessThanOrEqual(5.01)
  })

  it('builds a live response for arbitrary coordinates within the detour limit', () => {
    const primary: Coordinate[] = [[139.7, 35.69], [139.695, 35.692], [139.69, 35.69]]
    const alternate: Coordinate[] = [[139.7, 35.69], [139.695, 35.688], [139.69, 35.69]]
    const candidates: LiveRouteCandidate[] = [
      { id: 'primary', geometry: primary, distanceMeters: 1000, durationSeconds: 720, maneuvers: [] },
      { id: 'alternate', geometry: alternate, distanceMeters: 1100, durationSeconds: 790, maneuvers: [] },
    ]
    const response = createLiveRouteResponse({
      generatedAt: new Date('2026-08-14T14:30:00+09:00'),
      origin: { label: '任意の出発地', coordinate: primary[0] as Coordinate },
      destination: { label: '任意の目的地', coordinate: primary.at(-1) as Coordinate },
      candidates,
      buildings: [{
        id: 'building-1', height: 40,
        ring: [[139.697, 35.687], [139.693, 35.687], [139.693, 35.689], [139.697, 35.689], [139.697, 35.687]],
      }],
      treeCoordinates: [[139.695, 35.688]],
      shelteredPaths: [],
    })
    expect(response.dataMode).toBe('live-osm')
    expect(response.locations?.origin.label).toBe('任意の出発地')
    expect(response.coolWalkRoute.summary.distanceMeters).toBeLessThanOrEqual(1200)
    expect(response.shadows.features.length).toBeGreaterThan(0)
  })

  it('keeps the shortest route when an alternate is different but not cooler', () => {
    const origin: Coordinate = [139.7, 35.69]
    const destination: Coordinate = [139.702, 35.69]
    const primary: LiveRouteCandidate = {
      id: 'primary',
      geometry: [origin, destination],
      distanceMeters: 181,
      durationSeconds: 130,
      maneuvers: [],
    }
    const sunnyDetour: LiveRouteCandidate = {
      id: 'sunny-detour',
      geometry: [origin, [139.701, 35.6905], destination],
      distanceMeters: 218,
      durationSeconds: 165,
      maneuvers: [],
    }
    const response = createLiveRouteResponse({
      generatedAt: new Date('2026-08-14T14:30:00+09:00'),
      origin: { label: '出発地', coordinate: origin },
      destination: { label: '目的地', coordinate: destination },
      candidates: [primary, sunnyDetour],
      buildings: [],
      treeCoordinates: [],
      shelteredPaths: [],
    })

    expect(response.shortestRoute.id).toBe('primary')
    expect(response.coolWalkRoute.id).toBe('primary')
  })

  it('treats underground and indoor walkways as continuous shade', () => {
    const origin: Coordinate = [139.7, 35.69]
    const destination: Coordinate = [139.702, 35.69]
    const primary: LiveRouteCandidate = {
      id: 'street',
      geometry: [origin, destination],
      distanceMeters: 181,
      durationSeconds: 130,
      maneuvers: [],
    }
    const coveredGeometry: Coordinate[] = [origin, [139.701, 35.6902], destination]
    const covered: LiveRouteCandidate = {
      id: 'underground',
      geometry: coveredGeometry,
      distanceMeters: 188,
      durationSeconds: 145,
      maneuvers: [],
    }
    const response = createLiveRouteResponse({
      generatedAt: new Date('2026-08-14T14:30:00+09:00'),
      origin: { label: '出発地', coordinate: origin },
      destination: { label: '目的地', coordinate: destination },
      candidates: [primary, covered],
      buildings: [],
      treeCoordinates: [],
      shelteredPaths: [{ id: 'passage', kind: 'underground', geometry: coveredGeometry }],
    })

    expect(response.coolWalkRoute.id).toBe('underground')
    expect(response.coolWalkRoute.summary.shelteredDistanceMeters).toBeGreaterThan(150)
    expect(response.coolWalkRoute.summary.shadeRatio).toBeGreaterThan(response.shortestRoute.summary.shadeRatio)
    expect(response.coolWalkRoute.segments.some(segment => segment.type === 'COVERED')).toBe(true)
  })

  it('uses the nominated Google route as baseline and compares a different CoolWalk path', () => {
    const origin: Coordinate = [139.7626, 35.6995]
    const destination: Coordinate = [139.7519, 35.7056]
    const baseline: LiveRouteCandidate = {
      id: 'google-shortest', geometry: [origin, [139.757, 35.701], destination],
      distanceMeters: 1_300, durationSeconds: 960, maneuvers: [],
    }
    const shaded: LiveRouteCandidate = {
      id: 'google-corridor-left', geometry: [origin, [139.758, 35.705], destination],
      distanceMeters: 1_440, durationSeconds: 1_060, maneuvers: [],
    }
    const response = createLiveRouteResponse({
      generatedAt: new Date('2026-08-22T15:30:00+09:00'),
      origin: { label: '御茶ノ水駅', coordinate: origin },
      destination: { label: '東京ドーム', coordinate: destination },
      candidates: [baseline, shaded],
      baselineCandidateId: baseline.id,
      buildings: [],
      treeCoordinates: [],
      shelteredPaths: [{ id: 'covered', kind: 'covered', geometry: shaded.geometry }],
    })

    expect(response.shortestRoute).toMatchObject({ id: 'google-shortest', name: 'Google最短ルート' })
    expect(response.coolWalkRoute.id).toBe('google-corridor-left')
    expect(response.coolWalkRoute.geometry).not.toEqual(response.shortestRoute.geometry)
    expect(response.dataMode).toBe('google-routes-osm')
  })

  it('adopts the Google shortest route when it is cooler from Shinjuku west exit to Tokyo Metropolitan Government Building No. 1', () => {
    const origin: Coordinate = [139.69935, 35.69095]
    const destination: Coordinate = [139.69172, 35.68955]
    const googleShortest: LiveRouteCandidate = {
      id: 'google-shortest',
      geometry: [origin, [139.6966, 35.69031], [139.69318, 35.68982], destination],
      distanceMeters: 920,
      durationSeconds: 720,
      maneuvers: [],
    }
    const sunnyDetour: LiveRouteCandidate = {
      id: 'google-corridor-south',
      geometry: [origin, [139.69718, 35.68921], [139.69462, 35.68872], destination],
      distanceMeters: 1_060,
      durationSeconds: 840,
      maneuvers: [],
    }
    const shelteredPaths = [{
      id: 'west-underground',
      kind: 'underground' as const,
      geometry: googleShortest.geometry,
    }]
    const response = createLiveRouteResponse({
      generatedAt: new Date('2026-08-23T15:30:00+09:00'),
      origin: { label: '新宿駅西口', coordinate: origin },
      destination: { label: '東京都庁 第一本庁舎', coordinate: destination },
      candidates: [googleShortest, sunnyDetour],
      baselineCandidateId: googleShortest.id,
      buildings: [],
      treeCoordinates: [],
      shelteredPaths,
    })
    const alternateOnly = createLiveRouteResponse({
      generatedAt: new Date('2026-08-23T15:30:00+09:00'),
      origin: { label: '新宿駅西口', coordinate: origin },
      destination: { label: '東京都庁 第一本庁舎', coordinate: destination },
      candidates: [sunnyDetour],
      buildings: [],
      treeCoordinates: [],
      shelteredPaths,
    })

    expect(response.shortestRoute.summary.coolScore)
      .toBeGreaterThan(alternateOnly.shortestRoute.summary.coolScore)
    expect(response.coolWalkRoute.id).toBe('google-shortest')
    expect(response.coolWalkRoute.geometry).toEqual(response.shortestRoute.geometry)
    expect(response.comparison.distanceDifferenceMeters).toBe(0)
    expect(response.comparison.timeDifferenceMinutes).toBe(0)
  })

  it('rejects a candidate that cuts through a building when a walkable alternative exists', () => {
    const origin: Coordinate = [139.7, 35.69]
    const destination: Coordinate = [139.702, 35.69]
    const candidates: LiveRouteCandidate[] = [
      { id: 'through-building', geometry: [origin, destination], distanceMeters: 181, durationSeconds: 130, maneuvers: [] },
      {
        id: 'around-building',
        geometry: [origin, [139.7007, 35.69035], [139.7013, 35.69035], destination],
        distanceMeters: 220,
        durationSeconds: 165,
        maneuvers: [],
      },
    ]
    const response = createLiveRouteResponse({
      generatedAt: new Date('2026-08-14T14:30:00+09:00'),
      origin: { label: '出発地', coordinate: origin },
      destination: { label: '目的地', coordinate: destination },
      candidates,
      buildings: [{
        id: 'blocking-building',
        height: 15,
        ring: [
          [139.7008, 35.6899], [139.7012, 35.6899], [139.7012, 35.6901],
          [139.7008, 35.6901], [139.7008, 35.6899],
        ],
      }],
      treeCoordinates: [],
      shelteredPaths: [],
      maxDetourRatio: 1.3,
    })

    expect(response.shortestRoute.id).toBe('around-building')
    expect(response.coolWalkRoute.id).toBe('around-building')
    expect(response.coolWalkRoute.summary.buildingPenetrationMeters).toBe(0)
  })

  it('allows a route to use the station or venue footprint at its endpoint', () => {
    const origin: Coordinate = [139.7000, 35.6900]
    const destination: Coordinate = [139.7020, 35.6900]
    const candidate: LiveRouteCandidate = {
      id: 'station-exit',
      geometry: [origin, [139.7007, 35.6900], destination],
      distanceMeters: 181,
      durationSeconds: 130,
      maneuvers: [],
    }
    const response = createLiveRouteResponse({
      generatedAt: new Date('2026-08-14T14:30:00+09:00'),
      origin: { label: '駅構内', coordinate: origin },
      destination: { label: '目的地', coordinate: destination },
      candidates: [candidate],
      buildings: [{
        id: 'station-building',
        height: 18,
        ring: [
          [139.6999, 35.6898], [139.7008, 35.6898], [139.7008, 35.6902],
          [139.6999, 35.6902], [139.6999, 35.6898],
        ],
      }],
      treeCoordinates: [],
      shelteredPaths: [],
    })

    expect(response.shortestRoute.id).toBe('station-exit')
    expect(response.shortestRoute.summary.buildingPenetrationMeters).toBe(0)
  })
})
