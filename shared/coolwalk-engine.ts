import { getPosition } from 'suncalc'
import type { Coordinate, RouteCandidate, RouteSample, RouteScore, ScoredRouteCandidate } from './types'

const SAMPLE_DISTANCE = 5

export function sunStreakPenalty(streakDistance: number, sampleDistance = SAMPLE_DISTANCE): number {
  const scale = sampleDistance / SAMPLE_DISTANCE
  if (streakDistance <= 20) return 0
  if (streakDistance <= 50) return 0.5 * scale
  if (streakDistance <= 100) return 1 * scale
  return 2 * scale
}

export function scoreRouteSamples(samples: RouteSample[]): RouteScore {
  let sunStreak = 0
  let shadeStreak = 0
  let maxSunStreak = 0
  let baseCoolPoints = 0
  let penalty = 0
  let shadeDistance = 0
  let treeDistance = 0
  let totalDistance = 0
  let sunBlockCount = 0
  let shadeBlockCount = 0
  let activeSunBlockDistance = 0
  const completedSunBlocks: number[] = []
  let previousShade = false

  for (const sample of samples) {
    const distance = sample.distance
    if (distance <= 0) continue
    totalDistance += distance

    if (sample.shade) {
      shadeDistance += distance
      baseCoolPoints += 3 * distance / SAMPLE_DISTANCE
      shadeStreak += distance
      if (!previousShade) {
        shadeBlockCount += 1
        if (activeSunBlockDistance > 0) completedSunBlocks.push(activeSunBlockDistance)
        activeSunBlockDistance = 0
      }
      if (shadeStreak >= 15) {
        sunStreak = 0
      } else if (shadeStreak >= 5 && shadeStreak - distance < 5) {
        sunStreak *= 0.5
      }
    } else {
      if (previousShade || sunBlockCount === 0) sunBlockCount += 1
      shadeStreak = 0
      sunStreak += distance
      activeSunBlockDistance += distance
      maxSunStreak = Math.max(maxSunStreak, sunStreak)
      penalty += sunStreakPenalty(sunStreak, distance)
    }

    if (sample.tree) {
      treeDistance += distance
      baseCoolPoints += distance / SAMPLE_DISTANCE
    }
    previousShade = sample.shade
  }

  if (activeSunBlockDistance > 0) completedSunBlocks.push(activeSunBlockDistance)
  const averageSunStreak = completedSunBlocks.length
    ? completedSunBlocks.reduce((total, value) => total + value, 0) / completedSunBlocks.length
    : 0
  const shadeRatio = totalDistance ? shadeDistance / totalDistance : 0
  const treeRatio = totalDistance ? treeDistance / totalDistance : 0
  const continuity = 1 - Math.min(1, maxSunStreak / 200)
  const penaltyRate = totalDistance ? Math.min(15, penalty / (totalDistance / SAMPLE_DISTANCE) * 10) : 0
  const coolScore = Math.round(Math.max(0, Math.min(100,
    15 + shadeRatio * 65 + treeRatio * 15 + continuity * 20 - penaltyRate,
  )))

  return {
    baseCoolPoints: Number(baseCoolPoints.toFixed(2)),
    sunStreakPenalty: Number(penalty.toFixed(2)),
    finalCoolPoints: Number((baseCoolPoints - penalty).toFixed(2)),
    coolScore,
    shadeRatio: Number(shadeRatio.toFixed(4)),
    treeRatio: Number(treeRatio.toFixed(4)),
    maxSunStreak: Math.round(maxSunStreak),
    averageSunStreak: Math.round(averageSunStreak),
    sunBlockCount,
    shadeBlockCount,
  }
}

export function chooseCoolWalkRoute(
  candidates: RouteCandidate[],
  maxDetourRatio = 1.2,
  baselineDistanceMeters?: number,
): ScoredRouteCandidate {
  if (candidates.length === 0) throw new Error('At least one route candidate is required.')
  const shortestDistance = baselineDistanceMeters ?? Math.min(...candidates.map(route => route.distanceMeters))
  const distanceLimit = shortestDistance * maxDetourRatio
  const scored = candidates
    .filter(route => route.distanceMeters <= distanceLimit + 0.001)
    .map(route => ({ ...route, score: scoreRouteSamples(route.samples) }))
    .sort((a, b) => b.score.coolScore - a.score.coolScore
      || b.score.shadeRatio - a.score.shadeRatio
      || a.score.maxSunStreak - b.score.maxSunStreak
      || a.distanceMeters - b.distanceMeters)
  const selected = scored[0]
  if (!selected) throw new Error('No route satisfies the detour constraint.')
  return selected
}

export interface SolarPosition {
  altitudeDegrees: number
  bearingDegrees: number
  daylight: boolean
}

export function solarPosition(datetime: Date, coordinate: Coordinate): SolarPosition {
  const position = getPosition(datetime, coordinate[1], coordinate[0])
  // SunCalc 2.x returns refraction-corrected altitude and north-clockwise azimuth in degrees.
  const altitudeDegrees = position.altitude
  const bearingDegrees = position.azimuth
  return {
    altitudeDegrees,
    bearingDegrees,
    daylight: altitudeDegrees > 0,
  }
}

export class OffRouteDetector {
  private consecutiveSamples = 0

  constructor(
    private readonly thresholdMeters = 28,
    private readonly requiredSamples = 3,
    private readonly maximumAccuracyMeters = 50,
  ) {}

  update(distanceToRoute: number, accuracy: number): boolean {
    if (accuracy > this.maximumAccuracyMeters) return false
    this.consecutiveSamples = distanceToRoute >= this.thresholdMeters ? this.consecutiveSamples + 1 : 0
    return this.consecutiveSamples >= this.requiredSamples
  }

  reset(): void {
    this.consecutiveSamples = 0
  }
}
