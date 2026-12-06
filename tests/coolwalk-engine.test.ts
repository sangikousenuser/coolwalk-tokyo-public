import { describe, expect, it } from 'vitest'
import { OffRouteDetector, chooseCoolWalkRoute, scoreRouteSamples, solarPosition, sunStreakPenalty } from '../shared/coolwalk-engine'
import type { RouteSample } from '../shared/types'

function samples(count: number, shade: boolean, tree = false): RouteSample[] {
  return Array.from({ length: count }, () => ({ distance: 5, shade, tree }))
}

describe('sunStreakPenalty', () => {
  it('applies the requirement thresholds per 5 m sample', () => {
    expect(sunStreakPenalty(20)).toBe(0)
    expect(sunStreakPenalty(25)).toBe(0.5)
    expect(sunStreakPenalty(50)).toBe(0.5)
    expect(sunStreakPenalty(55)).toBe(1)
    expect(sunStreakPenalty(100)).toBe(1)
    expect(sunStreakPenalty(105)).toBe(2)
  })
})

describe('scoreRouteSamples', () => {
  it('strongly prefers broken-up sun exposure over one continuous sunny block', () => {
    const continuous = scoreRouteSamples(samples(24, false))
    const alternating = scoreRouteSamples([
      ...samples(4, false), ...samples(4, true),
      ...samples(4, false), ...samples(4, true),
      ...samples(4, false), ...samples(4, true),
    ])
    expect(continuous.maxSunStreak).toBe(120)
    expect(alternating.maxSunStreak).toBe(20)
    expect(alternating.sunStreakPenalty).toBeLessThan(continuous.sunStreakPenalty)
    expect(alternating.coolScore).toBeGreaterThan(continuous.coolScore)
  })

  it('does not treat trees as a cooling reset', () => {
    const result = scoreRouteSamples(samples(12, false, true))
    expect(result.maxSunStreak).toBe(60)
    expect(result.treeRatio).toBe(1)
    expect(result.sunStreakPenalty).toBeGreaterThan(0)
  })

  it('resets the streak after 15 m of shade', () => {
    const result = scoreRouteSamples([...samples(12, false), ...samples(3, true), ...samples(2, false)])
    expect(result.maxSunStreak).toBe(60)
    expect(result.sunBlockCount).toBe(2)
    expect(result.shadeBlockCount).toBe(1)
  })
})

describe('chooseCoolWalkRoute', () => {
  it('excludes a cooler route beyond the 20% distance limit', () => {
    const selected = chooseCoolWalkRoute([
      { id: 'short', distanceMeters: 1000, samples: samples(20, false) },
      { id: 'valid-cool', distanceMeters: 1180, samples: samples(20, true) },
      { id: 'too-far', distanceMeters: 1210, samples: samples(20, true, true) },
    ])
    expect(selected.id).toBe('valid-cool')
  })
})

describe('solarPosition', () => {
  it('distinguishes a Tokyo summer daytime position from night', () => {
    const daytime = solarPosition(new Date('2026-08-14T14:30:00+09:00'), [139.69935, 35.69095])
    const night = solarPosition(new Date('2026-08-14T23:30:00+09:00'), [139.69935, 35.69095])
    expect(daytime.daylight).toBe(true)
    expect(daytime.altitudeDegrees).toBeGreaterThan(30)
    expect(night.daylight).toBe(false)
  })
})

describe('OffRouteDetector', () => {
  it('requires three reliable consecutive off-route positions', () => {
    const detector = new OffRouteDetector(28, 3, 50)
    expect(detector.update(35, 12)).toBe(false)
    expect(detector.update(36, 12)).toBe(false)
    expect(detector.update(37, 12)).toBe(true)
  })

  it('ignores low-quality GPS samples', () => {
    const detector = new OffRouteDetector()
    expect(detector.update(100, 80)).toBe(false)
    expect(detector.update(100, 80)).toBe(false)
    expect(detector.update(100, 80)).toBe(false)
  })
})
