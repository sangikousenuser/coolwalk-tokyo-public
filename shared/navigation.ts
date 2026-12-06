import type { TurnInstruction } from './types'

const turnLabels: Record<TurnInstruction['direction'], string> = {
  straight: '直進',
  'slight-right': '斜め右へ',
  right: '右折',
  'sharp-right': '大きく右へ',
  'slight-left': '斜め左へ',
  left: '左折',
  'sharp-left': '大きく左へ',
  uturn: 'Uターン',
}

const turnRotations: Record<TurnInstruction['direction'], number> = {
  straight: 0,
  'slight-right': 45,
  right: 90,
  'sharp-right': 135,
  'slight-left': -45,
  left: -90,
  'sharp-left': -135,
  uturn: 180,
}

export interface NavigationManeuverPresentation {
  label: string
  detail: string
  rotationDegrees: number
}

export function formatNavigationManeuver(
  instruction?: TurnInstruction,
): NavigationManeuverPresentation {
  if (!instruction) {
    return { label: '目的地へ', detail: 'ルートに沿って進む', rotationDegrees: 0 }
  }
  return {
    label: turnLabels[instruction.direction],
    detail: instruction.roadName
      ? `${instruction.roadName}へ進む`
      : instruction.direction === 'straight'
        ? 'そのまま道なりに進む'
        : '次の交差点で進行方向を変更',
    rotationDegrees: turnRotations[instruction.direction],
  }
}
