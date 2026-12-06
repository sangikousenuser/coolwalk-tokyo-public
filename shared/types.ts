import type { FeatureCollection, LineString, Point, Polygon } from 'geojson'

export type Coordinate = [longitude: number, latitude: number]

export type SegmentType = 'COVERED' | 'SHADE' | 'TREE' | 'SUN' | 'LONG_SUN'

export interface RouteSample {
  coordinate?: Coordinate
  distance: number
  shade: boolean
  tree: boolean
  sheltered?: boolean
}

export interface RouteScore {
  baseCoolPoints: number
  sunStreakPenalty: number
  finalCoolPoints: number
  coolScore: number
  shadeRatio: number
  treeRatio: number
  maxSunStreak: number
  averageSunStreak: number
  sunBlockCount: number
  shadeBlockCount: number
}

export interface RouteSegment {
  id: string
  coordinates: Coordinate[]
  distance: number
  shadeRatio: number
  tree: boolean
  sunStreak: number
  type: SegmentType
}

export interface RouteSummary extends RouteScore {
  distanceMeters: number
  durationMinutes: number
  shelteredDistanceMeters: number
  buildingPenetrationMeters: number
}

export interface TurnInstruction {
  coordinate: Coordinate
  distanceFromStart: number
  direction: 'straight' | 'slight-right' | 'right' | 'sharp-right' | 'slight-left' | 'left' | 'sharp-left' | 'uturn'
  text: string
  roadName?: string
}

export interface RoutePlan {
  id: string
  name: '最短ルート' | 'Google最短ルート' | 'CoolWalk'
  geometry: Coordinate[]
  segments: RouteSegment[]
  summary: RouteSummary
  instructions: TurnInstruction[]
}

export interface RouteComparison {
  distanceDifferenceMeters: number
  timeDifferenceMinutes: number
  shadeRatioBefore: number
  shadeRatioAfter: number
  maxSunStreakBefore: number
  maxSunStreakAfter: number
}

export interface RouteResponse {
  generatedAt: string
  shortestRoute: RoutePlan
  coolWalkRoute: RoutePlan
  comparison: RouteComparison
  shadows: FeatureCollection<Polygon, { buildingId: string; height: number }>
  trees: FeatureCollection<Point, { id: string }>
  locations?: {
    origin: ResolvedLocation
    destination: ResolvedLocation
  }
  dataMode?: 'shinjuku-demo' | 'live-osm' | 'google-routes-osm'
  environmentMode?: 'osm-buildings-trees-and-shelter' | 'osm-buildings-and-trees' | 'sun-only-estimate' | 'night'
  routingWarnings?: string[]
  routingProviders?: {
    shortest: 'Google Routes'
    coolWalkCandidates: 'Google Routes'
    environment: 'OpenStreetMap / Overpass'
  }
}

export type NearbyFacilityKind = 'drinking_water' | 'park' | 'cool_spot' | 'mist'

export interface NearbyFacility {
  id: string
  kind: NearbyFacilityKind
  name: string
  coordinate: Coordinate
  source: '東京都水道局' | 'OpenStreetMap' | '東京都熱中症対策ポータル / OpenStreetMap'
  detail?: string
  website?: string
}

export interface NearbyFacilitiesResponse {
  generatedAt: string
  center: Coordinate
  radiusMeters: number
  facilities: NearbyFacility[]
  warnings: string[]
  attribution: string[]
}

export interface ResolvedLocation {
  label: string
  coordinate: Coordinate
}

export interface RouteSearchRequest {
  origin: string
  destination: string
  datetime: string
  originCoordinate?: Coordinate
  destinationCoordinate?: Coordinate
}

export interface LiveBuildingFootprint {
  id: string
  height: number
  ring: Coordinate[]
}

export interface LiveShelteredPath {
  id: string
  kind: 'underground' | 'indoor' | 'covered'
  geometry: Coordinate[]
}

export interface LiveManeuver {
  beginShapeIndex: number
  instruction: string
  streetNames: string[]
}

export interface LiveRouteCandidate {
  id: string
  geometry: Coordinate[]
  distanceMeters: number
  durationSeconds: number
  maneuvers: LiveManeuver[]
  warnings?: string[]
}

export interface RouteCandidate {
  id: string
  distanceMeters: number
  samples: RouteSample[]
  geometry?: Coordinate[]
}

export interface ScoredRouteCandidate extends RouteCandidate {
  score: RouteScore
}

export type RouteFeatureCollection = FeatureCollection<LineString, {
  id: string
  routeId: string
  type: SegmentType | 'SHORTEST'
  completed?: boolean
}>
