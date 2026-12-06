import type { Coordinate, TurnInstruction } from './types'

const EARTH_RADIUS_METERS = 6_371_008.8

const toRadians = (degrees: number) => degrees * Math.PI / 180
const toDegrees = (radians: number) => radians * 180 / Math.PI

export function distanceMeters(a: Coordinate, b: Coordinate): number {
  const latitudeDelta = toRadians(b[1] - a[1])
  const longitudeDelta = toRadians(b[0] - a[0])
  const latitudeA = toRadians(a[1])
  const latitudeB = toRadians(b[1])
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(latitudeA) * Math.cos(latitudeB) * Math.sin(longitudeDelta / 2) ** 2
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(haversine))
}

export function bearingDegrees(a: Coordinate, b: Coordinate): number {
  const latitudeA = toRadians(a[1])
  const latitudeB = toRadians(b[1])
  const longitudeDelta = toRadians(b[0] - a[0])
  const y = Math.sin(longitudeDelta) * Math.cos(latitudeB)
  const x = Math.cos(latitudeA) * Math.sin(latitudeB)
    - Math.sin(latitudeA) * Math.cos(latitudeB) * Math.cos(longitudeDelta)
  return (toDegrees(Math.atan2(y, x)) + 360) % 360
}

function localMeters(point: Coordinate, origin: Coordinate): [number, number] {
  const latitudeScale = Math.PI * EARTH_RADIUS_METERS / 180
  const longitudeScale = latitudeScale * Math.cos(toRadians(origin[1]))
  return [(point[0] - origin[0]) * longitudeScale, (point[1] - origin[1]) * latitudeScale]
}

function fromLocalMeters(point: [number, number], origin: Coordinate): Coordinate {
  const latitudeScale = Math.PI * EARTH_RADIUS_METERS / 180
  const longitudeScale = latitudeScale * Math.cos(toRadians(origin[1]))
  return [origin[0] + point[0] / longitudeScale, origin[1] + point[1] / latitudeScale]
}

export interface RouteMatch {
  coordinate: Coordinate
  distanceToRoute: number
  traveledDistance: number
  segmentIndex: number
}

export function matchPointToRoute(point: Coordinate, route: Coordinate[]): RouteMatch {
  if (route.length < 2) {
    throw new Error('Route matching requires at least two coordinates.')
  }

  let best: RouteMatch | undefined
  let distanceBeforeSegment = 0

  for (let index = 0; index < route.length - 1; index += 1) {
    const start = route[index]
    const end = route[index + 1]
    if (!start || !end) continue

    const localPoint = localMeters(point, start)
    const localEnd = localMeters(end, start)
    const lengthSquared = localEnd[0] ** 2 + localEnd[1] ** 2
    const projection = lengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, (localPoint[0] * localEnd[0] + localPoint[1] * localEnd[1]) / lengthSquared))
    const projectedLocal: [number, number] = [localEnd[0] * projection, localEnd[1] * projection]
    const deltaX = localPoint[0] - projectedLocal[0]
    const deltaY = localPoint[1] - projectedLocal[1]
    const distanceToRoute = Math.hypot(deltaX, deltaY)
    const segmentDistance = Math.sqrt(lengthSquared)

    if (!best || distanceToRoute < best.distanceToRoute) {
      best = {
        coordinate: fromLocalMeters(projectedLocal, start),
        distanceToRoute,
        traveledDistance: distanceBeforeSegment + segmentDistance * projection,
        segmentIndex: index,
      }
    }
    distanceBeforeSegment += segmentDistance
  }

  if (!best) throw new Error('Unable to match point to route.')
  return best
}

function normalizeTurnAngle(value: number): number {
  return ((value + 540) % 360) - 180
}

export function classifyTurn(previous: Coordinate, turn: Coordinate, next: Coordinate): TurnInstruction['direction'] {
  const delta = normalizeTurnAngle(bearingDegrees(turn, next) - bearingDegrees(previous, turn))
  const absoluteDelta = Math.abs(delta)
  if (absoluteDelta < 18) return 'straight'
  if (absoluteDelta >= 165) return 'uturn'
  if (delta > 0) {
    if (absoluteDelta < 45) return 'slight-right'
    if (absoluteDelta < 125) return 'right'
    return 'sharp-right'
  }
  if (absoluteDelta < 45) return 'slight-left'
  if (absoluteDelta < 125) return 'left'
  return 'sharp-left'
}

const directionLabels: Record<TurnInstruction['direction'], string> = {
  straight: '直進',
  'slight-right': '斜め右へ',
  right: '右折',
  'sharp-right': '大きく右へ',
  'slight-left': '斜め左へ',
  left: '左折',
  'sharp-left': '大きく左へ',
  uturn: 'Uターン',
}

export function buildTurnInstructions(route: Coordinate[], roadNames: string[] = []): TurnInstruction[] {
  const instructions: TurnInstruction[] = []
  let distanceFromStart = 0
  for (let index = 1; index < route.length - 1; index += 1) {
    const previous = route[index - 1]
    const turn = route[index]
    const next = route[index + 1]
    if (!previous || !turn || !next) continue
    distanceFromStart += distanceMeters(previous, turn)
    const direction = classifyTurn(previous, turn, next)
    if (direction === 'straight') continue
    const roadName = roadNames[index]
    instructions.push({
      coordinate: turn,
      distanceFromStart,
      direction,
      text: roadName ? `${roadName}を${directionLabels[direction]}` : directionLabels[direction],
      ...(roadName ? { roadName } : {}),
    })
  }
  return instructions
}

export function offsetCoordinate(origin: Coordinate, distance: number, bearing: number): Coordinate {
  const angularDistance = distance / EARTH_RADIUS_METERS
  const bearingRadians = toRadians(bearing)
  const latitude = toRadians(origin[1])
  const longitude = toRadians(origin[0])
  const nextLatitude = Math.asin(
    Math.sin(latitude) * Math.cos(angularDistance)
      + Math.cos(latitude) * Math.sin(angularDistance) * Math.cos(bearingRadians),
  )
  const nextLongitude = longitude + Math.atan2(
    Math.sin(bearingRadians) * Math.sin(angularDistance) * Math.cos(latitude),
    Math.cos(angularDistance) - Math.sin(latitude) * Math.sin(nextLatitude),
  )
  return [toDegrees(nextLongitude), toDegrees(nextLatitude)]
}

export function shadowPolygon(footprint: Coordinate[], height: number, sunAltitudeDegrees: number, sunBearingDegrees: number): Coordinate[] {
  if (sunAltitudeDegrees <= 0 || footprint.length < 4) return []
  const shadowLength = Math.min(250, height / Math.tan(toRadians(sunAltitudeDegrees)))
  const shadowBearing = (sunBearingDegrees + 180) % 360
  const projected = footprint.map(coordinate => offsetCoordinate(coordinate, shadowLength, shadowBearing))
  const ring = [...footprint.slice(0, -1), ...projected.slice(0, -1).reverse()]
  const first = ring[0]
  return first ? [...ring, first] : []
}
