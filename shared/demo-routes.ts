import type { Feature, FeatureCollection, Point, Polygon } from 'geojson'
import { buildTurnInstructions, shadowPolygon } from './geo'
import { solarPosition } from './coolwalk-engine'
import type { Coordinate, RoutePlan, RouteResponse, RouteScore, RouteSegment, SegmentType } from './types'

export const SHINJUKU_WEST_EXIT: Coordinate = [139.69935, 35.69095]
export const TOKYO_METRO_BUILDING: Coordinate = [139.69172, 35.68955]

const shortestGeometry: Coordinate[] = [
  SHINJUKU_WEST_EXIT,
  [139.69858, 35.69062],
  [139.69762, 35.69065],
  [139.69660, 35.69031],
  [139.69542, 35.69027],
  [139.69412, 35.69015],
  [139.69318, 35.68982],
  TOKYO_METRO_BUILDING,
]

const coolSouthGeometry: Coordinate[] = [
  SHINJUKU_WEST_EXIT,
  [139.69920, 35.69034],
  [139.69820, 35.68996],
  [139.69718, 35.68921],
  [139.69593, 35.68882],
  [139.69462, 35.68872],
  [139.69350, 35.68899],
  [139.69255, 35.68936],
  TOKYO_METRO_BUILDING,
]

const coolNorthGeometry: Coordinate[] = [
  SHINJUKU_WEST_EXIT,
  [139.69905, 35.69150],
  [139.69788, 35.69170],
  [139.69668, 35.69155],
  [139.69552, 35.69128],
  [139.69420, 35.69109],
  [139.69328, 35.69072],
  [139.69250, 35.69018],
  TOKYO_METRO_BUILDING,
]

const buildingFootprints: Array<{ id: string; height: number; ring: Coordinate[] }> = [
  { id: 'bldg-shinjuku-l', height: 48, ring: [[139.6989, 35.6900], [139.6980, 35.6900], [139.6980, 35.6895], [139.6989, 35.6895], [139.6989, 35.6900]] },
  { id: 'bldg-kogakuin', height: 143, ring: [[139.6969, 35.6903], [139.6961, 35.6903], [139.6961, 35.6897], [139.6969, 35.6897], [139.6969, 35.6903]] },
  { id: 'bldg-sumitomo', height: 210, ring: [[139.6939, 35.6910], [139.6930, 35.6910], [139.6930, 35.6903], [139.6939, 35.6903], [139.6939, 35.6910]] },
  { id: 'bldg-keio', height: 66, ring: [[139.6955, 35.6892], [139.6945, 35.6892], [139.6945, 35.6885], [139.6955, 35.6885], [139.6955, 35.6892]] },
  { id: 'bldg-tocho', height: 243, ring: [[139.6924, 35.6900], [139.6913, 35.6900], [139.6913, 35.6892], [139.6924, 35.6892], [139.6924, 35.6900]] },
]

const treeCoordinates: Coordinate[] = [
  [139.69882, 35.69044], [139.69840, 35.69016], [139.69778, 35.68968],
  [139.69734, 35.68932], [139.69668, 35.68902], [139.69605, 35.68886],
  [139.69529, 35.68876], [139.69451, 35.68878], [139.69391, 35.68891],
  [139.69327, 35.68908], [139.69278, 35.68930], [139.69225, 35.68944],
]

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value))
}

function decimalHour(datetime: Date): number {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Tokyo',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  const parts = formatter.formatToParts(datetime)
  const hour = Number(parts.find(part => part.type === 'hour')?.value ?? 14)
  const minute = Number(parts.find(part => part.type === 'minute')?.value ?? 30)
  return hour + minute / 60
}

function buildSegments(routeId: string, geometry: Coordinate[], types: SegmentType[], totalDistance: number): RouteSegment[] {
  const distance = totalDistance / (geometry.length - 1)
  let sunStreak = 0
  return geometry.slice(0, -1).flatMap((start, index) => {
    const end = geometry[index + 1]
    if (!end) return []
    const type = types[index] ?? 'SUN'
    sunStreak = type === 'SHADE' || type === 'COVERED'
      ? 0
      : type === 'LONG_SUN'
        ? sunStreak + distance
        : Math.max(0, sunStreak + distance * 0.5)
    return [{
      id: `${routeId}-${index}`,
      coordinates: [start, end],
      distance: Math.round(distance),
      shadeRatio: type === 'SHADE' || type === 'COVERED' ? 1 : type === 'TREE' ? 0.35 : 0,
      tree: type === 'TREE',
      sunStreak: Math.round(sunStreak),
      type,
    } satisfies RouteSegment]
  })
}

function scoreFields(values: Partial<RouteScore> & Pick<RouteScore, 'coolScore' | 'shadeRatio' | 'treeRatio' | 'maxSunStreak'>): RouteScore {
  return {
    baseCoolPoints: values.baseCoolPoints ?? 0,
    sunStreakPenalty: values.sunStreakPenalty ?? 0,
    finalCoolPoints: values.finalCoolPoints ?? 0,
    coolScore: values.coolScore,
    shadeRatio: values.shadeRatio,
    treeRatio: values.treeRatio,
    maxSunStreak: values.maxSunStreak,
    averageSunStreak: values.averageSunStreak ?? Math.round(values.maxSunStreak * 0.57),
    sunBlockCount: values.sunBlockCount ?? 4,
    shadeBlockCount: values.shadeBlockCount ?? 3,
  }
}

function createPlan(
  id: string,
  name: RoutePlan['name'],
  geometry: Coordinate[],
  types: SegmentType[],
  distanceMeters: number,
  durationMinutes: number,
  score: RouteScore,
): RoutePlan {
  return {
    id,
    name,
    geometry,
    segments: buildSegments(id, geometry, types, distanceMeters),
    summary: {
      ...score,
      distanceMeters,
      durationMinutes,
      shelteredDistanceMeters: 0,
      buildingPenetrationMeters: 0,
    },
    instructions: buildTurnInstructions(geometry, ['', '新宿副都心四号街路', '中央通り', '議事堂通り']),
  }
}

function createShadows(datetime: Date): FeatureCollection<Polygon, { buildingId: string; height: number }> {
  const sun = solarPosition(datetime, SHINJUKU_WEST_EXIT)
  if (!sun.daylight) return { type: 'FeatureCollection', features: [] }
  const features = buildingFootprints.flatMap(({ id, height, ring }) => {
    const coordinates = shadowPolygon(ring, height, sun.altitudeDegrees, sun.bearingDegrees)
    if (coordinates.length === 0) return []
    return [{
      type: 'Feature',
      properties: { buildingId: id, height },
      geometry: { type: 'Polygon', coordinates: [coordinates] },
    } satisfies Feature<Polygon, { buildingId: string; height: number }>]
  })
  return { type: 'FeatureCollection', features }
}

const trees: FeatureCollection<Point, { id: string }> = {
  type: 'FeatureCollection',
  features: treeCoordinates.map((coordinate, index) => ({
    type: 'Feature',
    properties: { id: `tree-${index + 1}` },
    geometry: { type: 'Point', coordinates: coordinate },
  })),
}

export function createDemoRouteResponse(datetimeInput: string | Date): RouteResponse {
  const datetime = datetimeInput instanceof Date ? datetimeInput : new Date(datetimeInput)
  if (Number.isNaN(datetime.getTime())) throw new Error('datetime must be a valid ISO-8601 value.')
  const hour = decimalHour(datetime)
  const distanceFromBaseline = Math.abs(hour - 14.5)
  const lateAfternoon = hour >= 16

  const shortestShadeRatio = clamp(0.42 + distanceFromBaseline * 0.025, 0.36, 0.56)
  const coolShadeRatio = clamp(0.68 + distanceFromBaseline * 0.018, 0.62, 0.77)
  const shortestMaxSun = Math.round(clamp(185 - distanceFromBaseline * 18, 95, 205))
  const coolMaxSun = Math.round(clamp(38 - distanceFromBaseline * 3, 24, 48))
  const shortestScore = Math.round(clamp(41 + (shortestShadeRatio - 0.42) * 80, 36, 54))
  const coolScore = Math.round(clamp(78 + (coolShadeRatio - 0.68) * 65, 74, 86))

  const shortestRoute = createPlan(
    'shortest',
    '最短ルート',
    shortestGeometry,
    lateAfternoon
      ? ['SUN', 'SHADE', 'LONG_SUN', 'SUN', 'SHADE', 'SUN', 'SHADE']
      : ['SUN', 'LONG_SUN', 'LONG_SUN', 'SUN', 'TREE', 'SHADE', 'SUN'],
    920,
    12,
    scoreFields({ coolScore: shortestScore, shadeRatio: shortestShadeRatio, treeRatio: 0.12, maxSunStreak: shortestMaxSun }),
  )

  const coolGeometry = lateAfternoon ? coolNorthGeometry : coolSouthGeometry
  const coolTypes: SegmentType[] = lateAfternoon
    ? ['SHADE', 'TREE', 'SHADE', 'TREE', 'SUN', 'SHADE', 'TREE', 'SHADE']
    : ['SHADE', 'TREE', 'SHADE', 'TREE', 'LONG_SUN', 'SHADE', 'TREE', 'SHADE']
  const coolWalkRoute = createPlan(
    'coolwalk',
    'CoolWalk',
    coolGeometry,
    coolTypes,
    1060,
    14,
    scoreFields({ coolScore, shadeRatio: coolShadeRatio, treeRatio: 0.31, maxSunStreak: coolMaxSun }),
  )

  return {
    generatedAt: datetime.toISOString(),
    shortestRoute,
    coolWalkRoute,
    comparison: {
      distanceDifferenceMeters: 140,
      timeDifferenceMinutes: 2,
      shadeRatioBefore: shortestShadeRatio,
      shadeRatioAfter: coolShadeRatio,
      maxSunStreakBefore: shortestMaxSun,
      maxSunStreakAfter: coolMaxSun,
    },
    shadows: createShadows(datetime),
    trees,
  }
}
