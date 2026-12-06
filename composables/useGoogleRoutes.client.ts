import type { Coordinate, LiveRouteCandidate } from '~/shared/types'

export type GoogleRouteLocation =
  | { query: string }
  | { coordinate: Coordinate; label: string }

export interface GoogleWalkingRoutesResult {
  baselineCandidateId: string
  candidates: LiveRouteCandidate[]
  origin: { coordinate: Coordinate; label: string }
  destination: { coordinate: Coordinate; label: string }
}

function withTimeout<T>(promise: Promise<T>, milliseconds = 20_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('Google歩行ルートの取得がタイムアウトしました。')), milliseconds)
    promise.then(
      value => { window.clearTimeout(timer); resolve(value) },
      error => { window.clearTimeout(timer); reject(error) },
    )
  })
}

function asGoogleLocation(location: GoogleRouteLocation): string | google.maps.LatLngLiteral {
  return 'query' in location
    ? location.query
    : { lng: location.coordinate[0], lat: location.coordinate[1] }
}

function coordinateFromPath(point: google.maps.LatLngAltitude): Coordinate {
  return [point.lng, point.lat]
}

function corridorWaypoints(origin: Coordinate, destination: Coordinate, side: -1 | 1): Coordinate[] {
  const latitudeScale = 111_320
  const longitudeScale = Math.max(1, latitudeScale * Math.cos((origin[1] + destination[1]) * Math.PI / 360))
  const deltaX = (destination[0] - origin[0]) * longitudeScale
  const deltaY = (destination[1] - origin[1]) * latitudeScale
  const directDistance = Math.max(1, Math.hypot(deltaX, deltaY))
  const offsetMeters = Math.min(210, Math.max(55, directDistance * 0.11)) * side
  return [0.34, 0.66].map((fraction) => {
    const x = deltaX * fraction - deltaY / directDistance * offsetMeters
    const y = deltaY * fraction + deltaX / directDistance * offsetMeters
    return [origin[0] + x / longitudeScale, origin[1] + y / latitudeScale]
  })
}

function candidateFromRoute(route: google.maps.routes.Route, id: string): LiveRouteCandidate | undefined {
  const geometry = route.path?.map(coordinateFromPath) ?? []
  if (geometry.length < 2 || !route.distanceMeters) return undefined
  return {
    id,
    geometry,
    distanceMeters: route.distanceMeters,
    durationSeconds: Math.max(1, Math.round((route.durationMillis ?? route.distanceMeters / 1.25 * 1000) / 1000)),
    maneuvers: [],
    warnings: route.warnings ?? [],
  }
}

function candidateFromDirectionsRoute(route: google.maps.DirectionsRoute, id: string): LiveRouteCandidate | undefined {
  const geometry = route.overview_path.map(point => [point.lng(), point.lat()] satisfies Coordinate)
  const distanceMeters = route.legs.reduce((total, leg) => total + (leg.distance?.value ?? 0), 0)
  const durationSeconds = route.legs.reduce((total, leg) => total + (leg.duration?.value ?? 0), 0)
  if (geometry.length < 2 || distanceMeters <= 0) return undefined
  return {
    id,
    geometry,
    distanceMeters,
    durationSeconds: Math.max(1, durationSeconds || Math.round(distanceMeters / 1.25)),
    maneuvers: [],
    warnings: route.warnings,
  }
}

function candidateSeparation(first: LiveRouteCandidate, second: LiveRouteCandidate): number {
  const sampleCount = Math.min(12, first.geometry.length)
  if (sampleCount < 2) return 1
  let separated = 0
  for (let index = 0; index < sampleCount; index += 1) {
    const point = first.geometry[Math.round(index * (first.geometry.length - 1) / (sampleCount - 1))]
    if (!point) continue
    const nearest = second.geometry.reduce((minimum, other) => {
      const dx = (point[0] - other[0]) * 91_000
      const dy = (point[1] - other[1]) * 111_320
      return Math.min(minimum, Math.hypot(dx, dy))
    }, Number.POSITIVE_INFINITY)
    if (nearest > 18) separated += 1
  }
  return separated / sampleCount
}

function deduplicate(candidates: LiveRouteCandidate[]): LiveRouteCandidate[] {
  return candidates.filter((candidate, index) => candidates.findIndex(other => (
    Math.abs(candidate.distanceMeters - other.distanceMeters) <= 20
    && candidateSeparation(candidate, other) <= 0.05
    && candidateSeparation(other, candidate) <= 0.05
  )) === index)
}

export function useGoogleRoutes() {
  const { loadMapsLibrary, loadRoutesLibrary } = useGoogleMaps()

  async function computeDirectionsFallback(
    originInput: GoogleRouteLocation,
    destinationInput: GoogleRouteLocation,
  ): Promise<GoogleWalkingRoutesResult> {
    await loadMapsLibrary()
    const service = new google.maps.DirectionsService()
    const common: google.maps.DirectionsRequest = {
      origin: asGoogleLocation(originInput),
      destination: asGoogleLocation(destinationInput),
      travelMode: google.maps.TravelMode.WALKING,
      region: 'jp',
    }
    const primaryResponse = await withTimeout(service.route({ ...common, provideRouteAlternatives: true }))
    const primaryCandidates = primaryResponse.routes.flatMap((route, index) => {
      const candidate = candidateFromDirectionsRoute(route, index === 0 ? 'google-shortest' : `google-alternate-${index}`)
      return candidate ? [candidate] : []
    })
    const baseline = primaryCandidates[0]
    const originCoordinate = baseline?.geometry[0]
    const destinationCoordinate = baseline?.geometry.at(-1)
    if (!baseline || !originCoordinate || !destinationCoordinate) {
      throw new Error('Googleから歩行ルートが返されませんでした。')
    }
    const corridorRequests = ([-1, 1] as const).map(async (side) => {
      const response = await withTimeout(service.route({
        ...common,
        origin: { lng: originCoordinate[0], lat: originCoordinate[1] },
        destination: { lng: destinationCoordinate[0], lat: destinationCoordinate[1] },
        waypoints: corridorWaypoints(originCoordinate, destinationCoordinate, side).map(coordinate => ({
          location: { lng: coordinate[0], lat: coordinate[1] },
          stopover: false,
        })),
        provideRouteAlternatives: false,
      }))
      const route = response.routes[0]
      return route ? candidateFromDirectionsRoute(route, `google-corridor-${side < 0 ? 'left' : 'right'}`) : undefined
    })
    const corridorResults = await Promise.allSettled(corridorRequests)
    const corridorCandidates = corridorResults.flatMap(result => (
      result.status === 'fulfilled' && result.value ? [result.value] : []
    ))
    const candidates = deduplicate([...primaryCandidates, ...corridorCandidates])
    if (candidates.length < 2) throw new Error('Cool Walk比較用のGoogle歩行ルート候補を取得できませんでした。')
    return {
      baselineCandidateId: baseline.id,
      candidates,
      origin: { coordinate: originCoordinate, label: 'query' in originInput ? originInput.query : originInput.label },
      destination: { coordinate: destinationCoordinate, label: 'query' in destinationInput ? destinationInput.query : destinationInput.label },
    }
  }

  async function computeGoogleWalkingRoutes(
    originInput: GoogleRouteLocation,
    destinationInput: GoogleRouteLocation,
  ): Promise<GoogleWalkingRoutesResult> {
    try {
      let Route: google.maps.RoutesLibrary['Route']
      try {
        ({ Route } = await loadRoutesLibrary())
      } catch {
        return await computeDirectionsFallback(originInput, destinationInput)
      }
      const fields = ['path', 'distanceMeters', 'durationMillis', 'warnings']
      const common = {
        origin: asGoogleLocation(originInput),
        destination: asGoogleLocation(destinationInput),
        travelMode: 'WALKING' as const,
        polylineQuality: 'HIGH_QUALITY' as const,
        language: 'ja',
        region: 'jp',
        fields,
      }
      let primaryResponse: Awaited<ReturnType<typeof Route.computeRoutes>>
      try {
        primaryResponse = await withTimeout(Route.computeRoutes({ ...common, computeAlternativeRoutes: true }))
      } catch {
        return await computeDirectionsFallback(originInput, destinationInput)
      }
      const primaryCandidates = (primaryResponse.routes ?? []).flatMap((route: google.maps.routes.Route, index: number) => {
        const candidate = candidateFromRoute(route, index === 0 ? 'google-shortest' : `google-alternate-${index}`)
        return candidate ? [candidate] : []
      })
      const baseline = primaryCandidates[0]
      const originCoordinate = baseline?.geometry[0]
      const destinationCoordinate = baseline?.geometry.at(-1)
      if (!baseline || !originCoordinate || !destinationCoordinate) {
        throw new Error('Google Routesから歩行ルートが返されませんでした。')
      }

      const corridorRequests = ([-1, 1] as const).map(async (side) => {
        const response = await withTimeout(Route.computeRoutes({
          ...common,
          origin: { lng: originCoordinate[0], lat: originCoordinate[1] },
          destination: { lng: destinationCoordinate[0], lat: destinationCoordinate[1] },
          intermediates: corridorWaypoints(originCoordinate, destinationCoordinate, side).map(coordinate => ({
            location: { lng: coordinate[0], lat: coordinate[1] },
            via: true,
          })),
          computeAlternativeRoutes: false,
        }))
        const route = response.routes?.[0]
        return route ? candidateFromRoute(route, `google-corridor-${side < 0 ? 'left' : 'right'}`) : undefined
      })
      const corridorResults = await Promise.allSettled(corridorRequests)
      const corridorCandidates = corridorResults.flatMap(result => (
        result.status === 'fulfilled' && result.value ? [result.value] : []
      ))
      const candidates = deduplicate([...primaryCandidates, ...corridorCandidates])
      if (candidates.length < 2) {
        throw new Error('Cool Walk比較用のGoogle歩行ルート候補を取得できませんでした。')
      }
      return {
        baselineCandidateId: baseline.id,
        candidates,
        origin: {
          coordinate: originCoordinate,
          label: 'query' in originInput ? originInput.query : originInput.label,
        },
        destination: {
          coordinate: destinationCoordinate,
          label: 'query' in destinationInput ? destinationInput.query : destinationInput.label,
        },
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/api|denied|permission|authorized|enabled/i.test(message)) {
        throw new Error('Google Routes APIを有効化し、ブラウザAPIキーのAPI制限に追加してください。')
      }
      throw error
    }
  }

  return { computeGoogleWalkingRoutes }
}
