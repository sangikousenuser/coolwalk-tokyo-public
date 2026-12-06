import { describe, expect, it } from 'vitest'
import { formatNavigationManeuver } from '../shared/navigation'

describe('navigation maneuver presentation', () => {
  it('shows a reliable Japanese right-turn instruction without upstream mixed-language text', () => {
    const result = formatNavigationManeuver({
      coordinate: [139.76, 35.70],
      distanceFromStart: 120,
      direction: 'right',
      text: '右方向です。その先the crosswalkです。',
    })
    expect(result).toEqual({
      label: '右折',
      detail: '次の交差点で進行方向を変更',
      rotationDegrees: 90,
    })
  })

  it('uses the road name and rotates the arrow for a left turn', () => {
    const result = formatNavigationManeuver({
      coordinate: [139.76, 35.70],
      distanceFromStart: 80,
      direction: 'left',
      text: '左方向です。',
      roadName: '外堀通り',
    })
    expect(result.label).toBe('左折')
    expect(result.detail).toBe('外堀通りへ進む')
    expect(result.rotationDegrees).toBe(-90)
  })
})
