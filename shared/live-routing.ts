import type { Feature, FeatureCollection, Point, Polygon } from 'geojson'
import { chooseCoolWalkRoute, scoreRouteSamples, solarPosition } from './coolwalk-engine'
import { buildTurnInstructions, classifyTurn, distanceMeters, matchPointToRoute, shadowPolygon } from './geo'
import type {
  Coordinate,
  LiveBuildingFootprint,
  LiveRouteCandidate,
  LiveShelteredPath,
  ResolvedLocation,
  RoutePlan,
  RouteResponse,
  RouteSample,
  RouteSegment,
  SegmentType,
  TurnInstruction,
} from './types'

interface SampledPoint extends RouteSample {
  coordinate: Coordinate
  distanceFromStart: number
}

export interface LiveRouteResponseInput {
  generatedAt: Date
  origin: ResolvedLocation
  destination: ResolvedLocation
  candidates: LiveRouteCandidate[]
  baselineCandidateId?: string
  buildings: LiveBuildingFootprint[]
  treeCoordinates: Coordinate[]
  shelteredPaths: LiveShelteredPath[]
  maxDetourRatio?: number
}

export function decodePolyline6(encoded: string): Coordinate[] {
  const coordinates: Coordinate[] = []
  let index = 0
  let latitude = 0
  let longitude = 0

  while (index < encoded.length) {
    const values: number[] = []
    for (let component = 0; component < 2; component += 1) {
      let result = 0
      let shift = 0
      let byte = 0
      do {
        const code = encoded.charCodeAt(index) - 63
        index += 1
        byte = code
        result |= (byte & 0x1f) << shift
        shift += 5
      } while (byte >= 0x20 && index <= encoded.length)
      values.push((result & 1) ? ~(result >> 1) : result >> 1)
    }
    latitude += values[0] ?? 0
    longitude += values[1] ?? 0
    coordinates.push([longitude / 1e6, latitude / 1e6])
  }
  return coordinates
}

function interpolate(start: Coordinate, end: Coordinate, ratio: number): Coordinate {
  return [
    start[0] + (end[0] - start[0]) * ratio,
    start[1] + (end[1] - start[1]) * ratio,
  ]
}

export function sampleRouteGeometry(geometry: Coordinate[], intervalMeters = 5): SampledPoint[] {
  const samples: SampledPoint[] = []
  let distanceFromStart = 0
  for (let index = 0; index < geometry.length - 1; index += 1) {
    const start = geometry[index]
    const end = geometry[index + 1]
    if (!start || !end) continue
    const segmentDistance = distanceMeters(start, end)
    const divisions = Math.max(1, Math.ceil(segmentDistance / intervalMeters))
    const sampleDistance = segmentDistance / divisions
    for (let division = 1; division <= divisions; division += 1) {
      distanceFromStart += sampleDistance
      samples.push({
        coordinate: interpolate(start, end, division / divisions),
        distance: sampleDistance,
        distanceFromStart,
        shade: false,
        tree: false,
      })
    }
  }
  return samples
}

function pointInRing(point: Coordinate, ring: Coordinate[]): boolean {
  let inside = false
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const currentPoint = ring[index]
    const previousPoint = ring[previous]
    if (!currentPoint || !previousPoint) continue
    const intersects = ((currentPoint[1] > point[1]) !== (previousPoint[1] > point[1]))
      && (point[0] < (previousPoint[0] - currentPoint[0]) * (point[1] - currentPoint[1])
        / (previousPoint[1] - currentPoint[1]) + currentPoint[0])
    if (intersects) inside = !inside
  }
  return inside
}

function createEnvironment(
  datetime: Date,
  coordinate: Coordinate,
  buildings: LiveBuildingFootprint[],
  treeCoordinates: Coordinate[],
): {
  shadows: FeatureCollection<Polygon, { buildingId: string; height: number }>
  trees: FeatureCollection<Point, { id: string }>
  daylight: boolean
} {
  const sun = solarPosition(datetime, coordinate)
  const shadowFeatures = sun.daylight
    ? buildings.flatMap((building) => {
        const ring = shadowPolygon(building.ring, building.height, sun.altitudeDegrees, sun.bearingDegrees)
        if (ring.length < 4) return []
        return [{
          type: 'Feature',
          properties: { buildingId: building.id, height: building.height },
          geometry: { type: 'Polygon', coordinates: [ring] },
        } satisfies Feature<Polygon, { buildingId: string; height: number }>]
      })
    : []
  return {
    shadows: { type: 'FeatureCollection', features: shadowFeatures },
    trees: {
      type: 'FeatureCollection',
      features: treeCoordinates.map((tree, index) => ({
        type: 'Feature',
        properties: { id: `osm-tree-${index + 1}` },
        geometry: { type: 'Point', coordinates: tree },
      })),
    },
    daylight: sun.daylight,
  }
}

function enrichSamples(
  samples: SampledPoint[],
  shadows: FeatureCollection<Polygon, { buildingId: string; height: number }>,
  trees: Coordinate[],
  shelteredPaths: LiveShelteredPath[],
  daylight: boolean,
): SampledPoint[] {
  return samples.map((sample) => {
    const sheltered = shelteredPaths.some(path => path.geometry.length >= 2
      && matchPointToRoute(sample.coordinate, path.geometry).distanceToRoute <= 7)
    return {
      ...sample,
      sheltered,
      shade: sheltered || !daylight
        || shadows.features.some(feature => pointInRing(sample.coordinate, feature.geometry.coordinates[0] as Coordinate[])),
      tree: trees.some(tree => distanceMeters(sample.coordinate, tree) <= 11),
    }
  })
}

function samplesToSegments(routeId: string, start: Coordinate, samples: SampledPoint[]): RouteSegment[] {
  const segments: RouteSegment[] = []
  let previousCoordinate = start
  let sunStreak = 0

  for (const sample of samples) {
    sunStreak = sample.shade ? 0 : sunStreak + sample.distance
    const type: SegmentType = sample.sheltered
      ? 'COVERED'
      : sample.shade
        ? 'SHADE'
      : sample.tree
        ? 'TREE'
        : sunStreak >= 50
          ? 'LONG_SUN'
          : 'SUN'
    const current = segments.at(-1)
    if (current?.type === type) {
      current.coordinates.push(sample.coordinate)
      current.distance += sample.distance
      current.sunStreak = Math.round(sunStreak)
    } else {
      segments.push({
        id: `${routeId}-${segments.length}`,
        coordinates: [previousCoordinate, sample.coordinate],
        distance: sample.distance,
        shadeRatio: sample.shade ? 1 : sample.tree ? 0.35 : 0,
        tree: sample.tree,
        sunStreak: Math.round(sunStreak),
        type,
      })
    }
    previousCoordinate = sample.coordinate
  }
  return segments.map(segment => ({ ...segment, distance: Math.round(segment.distance) }))
}

function cumulativeDistances(geometry: Coordinate[]): number[] {
  const distances = [0]
  for (let index = 1; index < geometry.length; index += 1) {
    const previous = geometry[index - 1]
    const current = geometry[index]
    distances.push((distances.at(-1) ?? 0) + (previous && current ? distanceMeters(previous, current) : 0))
  }
  return distances
}

function createInstructions(candidate: LiveRouteCandidate): TurnInstruction[] {
  const cumulative = cumulativeDistances(candidate.geometry)
  const instructions = candidate.maneuvers.flatMap((maneuver) => {
    const index = Math.max(1, Math.min(candidate.geometry.length - 2, maneuver.beginShapeIndex))
    const previous = candidate.geometry[Math.max(0, index - 2)]
    const turn = candidate.geometry[index]
    const next = candidate.geometry[Math.min(candidate.geometry.length - 1, index + 2)]
    if (!previous || !turn || !next || maneuver.beginShapeIndex <= 0 || maneuver.beginShapeIndex >= candidate.geometry.length - 1) return []
    const roadName = maneuver.streetNames[0]
    return [{
      coordinate: turn,
      distanceFromStart: cumulative[index] ?? 0,
      direction: classifyTurn(previous, turn, next),
      text: maneuver.instruction,
      ...(roadName ? { roadName } : {}),
    } satisfies TurnInstruction]
  })
  return instructions.length > 0 ? instructions : buildTurnInstructions(candidate.geometry)
}

function createPlan(
  candidate: LiveRouteCandidate,
  name: RoutePlan['name'],
  samples: SampledPoint[],
  buildingPenetrationMeters: number,
): RoutePlan {
  const score = scoreRouteSamples(samples)
  const firstCoordinate = candidate.geometry[0]
  if (!firstCoordinate) throw new Error('A live route candidate must contain geometry.')
  return {
    id: candidate.id,
    name,
    geometry: candidate.geometry,
    segments: samplesToSegments(candidate.id, firstCoordinate, samples),
    summary: {
      ...score,
      distanceMeters: Math.round(candidate.distanceMeters),
      durationMinutes: Math.max(1, Math.ceil(candidate.durationSeconds / 60)),
      shelteredDistanceMeters: Math.round(samples.reduce(
        (total, sample) => total + (sample.sheltered ? sample.distance : 0),
        0,
      )),
      buildingPenetrationMeters: Math.round(buildingPenetrationMeters),
    },
    instructions: createInstructions(candidate),
  }
}

function buildingPenetrationDistance(
  samples: SampledPoint[],
  buildings: LiveBuildingFootprint[],
  origin: Coordinate,
  destination: Coordinate,
): number {
  const totalDistance = samples.at(-1)?.distanceFromStart ?? 0
  const endpointBuildingIds = new Set(buildings
    .filter(building => pointInRing(origin, building.ring) || pointInRing(destination, building.ring))
    .map(building => building.id))
  return samples.reduce((total, sample) => {
    const endpointBuffer = sample.distanceFromStart <= 30 || totalDistance - sample.distanceFromStart <= 30
    if (endpointBuffer || sample.sheltered) return total
    // Ignore points close to an OSM footprint edge: pedestrian centerlines and
    // building polygons can be misaligned by a couple of metres.
    const insideBuilding = buildings.some(building => !endpointBuildingIds.has(building.id)
      && pointInRing(sample.coordinate, building.ring)
      && building.ring.length >= 2
      && matchPointToRoute(sample.coordinate, building.ring).distanceToRoute >= 2.5)
    return total + (insideBuilding ? sample.distance : 0)
  }, 0)
}

export function createLiveRouteResponse(input: LiveRouteResponseInput): RouteResponse {
  if (input.candidates.length === 0) throw new Error('At least one live route candidate is required.')
  const environment = createEnvironment(
    input.generatedAt,
    input.origin.coordinate,
    input.buildings,
    input.treeCoordinates,
  )
  const evaluated = input.candidates.map((candidate) => {
    const samples = enrichSamples(
      sampleRouteGeometry(candidate.geometry),
      environment.shadows,
      input.treeCoordinates,
      input.shelteredPaths,
      environment.daylight,
    )
    return {
      candidate,
      samples,
      score: scoreRouteSamples(samples),
      buildingPenetrationMeters: buildingPenetrationDistance(
        samples,
        input.buildings,
        input.origin.coordinate,
        input.destination.coordinate,
      ),
    }
  })
  const safeCandidates = evaluated.filter(value => value.buildingPenetrationMeters <= 10)
  const minimumPenetration = Math.min(...evaluated.map(value => value.buildingPenetrationMeters))
  console.info(JSON.stringify({
    event: 'coolwalk_route_evaluation',
    candidates: evaluated.map(value => ({
      id: value.candidate.id,
      distanceMeters: Math.round(value.candidate.distanceMeters),
      coolScore: value.score.coolScore,
      shadeRatio: value.score.shadeRatio,
      maxSunStreak: value.score.maxSunStreak,
      shelteredDistanceMeters: Math.round(value.samples.reduce(
        (total, sample) => total + (sample.sheltered ? sample.distance : 0),
        0,
      )),
      buildingPenetrationMeters: Math.round(value.buildingPenetrationMeters),
    })),
  }))
  const usableCandidates = safeCandidates.length > 0
    ? safeCandidates
    : evaluated.filter(value => value.buildingPenetrationMeters <= minimumPenetration + 0.1)
  const requestedBaseline = input.baselineCandidateId
    ? evaluated.find(value => value.candidate.id === input.baselineCandidateId)
    : undefined
  const shortest = requestedBaseline
    ?? [...usableCandidates].sort((a, b) => a.candidate.distanceMeters - b.candidate.distanceMeters)[0]
  if (!shortest) throw new Error('Unable to determine shortest live route.')

  const separationRatio = (first: LiveRouteCandidate, second: LiveRouteCandidate): number => {
    const samples = sampleRouteGeometry(first.geometry, 35)
    if (samples.length === 0) return 0
    const separated = samples.filter(sample => matchPointToRoute(sample.coordinate, second.geometry).distanceToRoute >= 15)
    return separated.length / samples.length
  }
  const googleAlternates = input.baselineCandidateId
    ? evaluated.filter(value => value.candidate.id !== shortest.candidate.id
      && value.candidate.distanceMeters
        <= shortest.candidate.distanceMeters * (input.maxDetourRatio ?? 1.2) + 0.001)
    : usableCandidates
  const differentGoogleAlternates = googleAlternates.filter(value => (
    separationRatio(value.candidate, shortest.candidate) >= 0.08
      || separationRatio(shortest.candidate, value.candidate) >= 0.08
  ))
  const shapePool = differentGoogleAlternates.length > 0 ? differentGoogleAlternates : googleAlternates
  const safeShapePool = shapePool.filter(value => value.buildingPenetrationMeters <= 10)
  const minimumAlternatePenetration = shapePool.length > 0
    ? Math.min(...shapePool.map(value => value.buildingPenetrationMeters))
    : Number.POSITIVE_INFINITY
  // Google has already validated these as walkable paths. OSM footprints can be
  // offset from pedestrian centre lines, so retain the least-penetrating Google
  // alternate when the local footprint check rejects every alternative.
  const coolCandidateSource = input.baselineCandidateId
    ? (safeShapePool.length > 0
        ? safeShapePool
        : shapePool.filter(value => value.buildingPenetrationMeters <= minimumAlternatePenetration + 0.1))
    : usableCandidates
  const coolPool = input.baselineCandidateId
    ? coolCandidateSource.filter(value => value.candidate.id !== shortest.candidate.id)
    : coolCandidateSource
  const eligibleCoolPool = coolPool.filter(value => value.candidate.distanceMeters
    <= shortest.candidate.distanceMeters * (input.maxDetourRatio ?? 1.2) + 0.001)
  const selected = eligibleCoolPool.length > 0 ? chooseCoolWalkRoute(eligibleCoolPool.map(value => ({
    id: value.candidate.id,
    distanceMeters: value.candidate.distanceMeters,
    samples: value.samples,
  })), input.maxDetourRatio ?? 1.2, shortest.candidate.distanceMeters) : undefined
  const selectedAlternate = selected
    ? evaluated.find(value => value.candidate.id === selected.id)
    : undefined
  // The Google baseline is a valid CoolWalk result too. Only accept a detour
  // when it produces a strictly higher Cool Score; equal or lower scores do
  // not justify sending the user along a longer route.
  const cool = selectedAlternate && selectedAlternate.score.coolScore > shortest.score.coolScore
    ? selectedAlternate
    : shortest
  const shortestPlan = createPlan(
    shortest.candidate,
    input.baselineCandidateId ? 'Google最短ルート' : '最短ルート',
    shortest.samples,
    shortest.buildingPenetrationMeters,
  )
  const coolWalkPlan = createPlan(
    cool.candidate,
    'CoolWalk',
    cool.samples,
    cool.buildingPenetrationMeters,
  )
  const environmentMode: RouteResponse['environmentMode'] = !environment.daylight
    ? 'night'
    : input.shelteredPaths.length > 0
      ? 'osm-buildings-trees-and-shelter'
      : input.buildings.length > 0 || input.treeCoordinates.length > 0
        ? 'osm-buildings-and-trees'
        : 'sun-only-estimate'

  return {
    generatedAt: input.generatedAt.toISOString(),
    shortestRoute: shortestPlan,
    coolWalkRoute: coolWalkPlan,
    comparison: {
      distanceDifferenceMeters: Math.round(coolWalkPlan.summary.distanceMeters - shortestPlan.summary.distanceMeters),
      timeDifferenceMinutes: Math.max(0, coolWalkPlan.summary.durationMinutes - shortestPlan.summary.durationMinutes),
      shadeRatioBefore: shortestPlan.summary.shadeRatio,
      shadeRatioAfter: coolWalkPlan.summary.shadeRatio,
      maxSunStreakBefore: shortestPlan.summary.maxSunStreak,
      maxSunStreakAfter: coolWalkPlan.summary.maxSunStreak,
    },
    shadows: environment.shadows,
    trees: environment.trees,
    locations: { origin: input.origin, destination: input.destination },
    dataMode: input.baselineCandidateId ? 'google-routes-osm' : 'live-osm',
    environmentMode,
    ...(shortest.candidate.warnings?.length ? { routingWarnings: shortest.candidate.warnings } : {}),
    ...(input.baselineCandidateId ? {
      routingProviders: {
        shortest: 'Google Routes',
        coolWalkCandidates: 'Google Routes',
        environment: 'OpenStreetMap / Overpass',
      },
    } : {}),
  }
}
