import { z } from 'zod'
import { distanceMeters, matchPointToRoute } from '../../shared/geo'
import { decodePolyline6 } from '../../shared/live-routing'
import type {
  Coordinate,
  LiveBuildingFootprint,
  LiveRouteCandidate,
  LiveShelteredPath,
  NearbyFacility,
  ResolvedLocation,
} from '../../shared/types'

const CLIENT_ID = 'coolwalk-tokyo-prototype'
const MAX_JSON_BYTES = 2_500_000

const nominatimResultSchema = z.object({
  display_name: z.string(),
  lat: z.string(),
  lon: z.string(),
})

const valhallaManeuverSchema = z.object({
  begin_shape_index: z.number().int().nonnegative(),
  instruction: z.string().default(''),
  street_names: z.array(z.string()).optional().default([]),
})

const valhallaTripSchema = z.object({
  summary: z.object({
    length: z.number().nonnegative(),
    time: z.number().nonnegative(),
  }),
  legs: z.array(z.object({
    shape: z.string().min(1),
    maneuvers: z.array(valhallaManeuverSchema).optional().default([]),
  })).min(1),
})

const valhallaResponseSchema = z.object({
  trip: valhallaTripSchema,
  alternates: z.array(z.object({ trip: valhallaTripSchema })).optional().default([]),
})

const coordinatePairSchema = z.tuple([z.number(), z.number()])

const osrmResponseSchema = z.object({
  code: z.literal('Ok'),
  routes: z.array(z.object({
    distance: z.number().nonnegative(),
    duration: z.number().nonnegative(),
    geometry: z.object({
      type: z.literal('LineString'),
      coordinates: z.array(coordinatePairSchema).min(2),
    }),
    legs: z.array(z.object({
      steps: z.array(z.object({
        name: z.string().optional().default(''),
        maneuver: z.object({
          location: coordinatePairSchema,
          type: z.string(),
          modifier: z.string().optional(),
        }),
      })).optional().default([]),
    })).optional().default([]),
  })).min(1),
})

const overpassResponseSchema = z.object({
  elements: z.array(z.object({
    type: z.enum(['node', 'way', 'relation']),
    id: z.number(),
    lat: z.number().optional(),
    lon: z.number().optional(),
    center: z.object({ lat: z.number(), lon: z.number() }).optional(),
    tags: z.record(z.string(), z.string()).optional().default({}),
    geometry: z.array(z.object({ lat: z.number(), lon: z.number() })).optional(),
  })),
})

const tokyoWaterResponseSchema = z.object({
  hits: z.array(z.object({
    row: z.number(),
    緯度: z.number(),
    経度: z.number(),
    施設名称: z.string(),
    所在地: z.string().optional().default(''),
    水飲み栓設置場所: z.string().optional().default(''),
    入場料等: z.string().optional().default(''),
    タイプ: z.string().optional().default(''),
  })),
})

export type LocationInput =
  | { query: string }
  | { lat: number; lng: number; label?: string }

export interface LiveEnvironmentResult {
  buildings: LiveBuildingFootprint[]
  treeCoordinates: Coordinate[]
  shelteredPaths: LiveShelteredPath[]
}

export interface NearbyFacilitiesResult {
  facilities: NearbyFacility[]
  warnings: string[]
}

function providerUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/$/, '')}${path}`
}

async function fetchJson(
  url: string,
  init: RequestInit,
  maximumBytes = MAX_JSON_BYTES,
  timeoutMilliseconds = 20_000,
): Promise<unknown> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMilliseconds) })
  if (!response.ok) throw new Error(`Upstream request failed with ${response.status}.`)
  const contentLength = Number(response.headers.get('content-length') ?? 0)
  if (contentLength > maximumBytes) throw new Error('Upstream response is larger than allowed.')
  const text = await response.text()
  if (text.length * 2 > maximumBytes) throw new Error('Upstream response is larger than allowed.')
  return JSON.parse(text) as unknown
}

export async function geocodeQuery(query: string, env: Cloudflare.Env): Promise<ResolvedLocation> {
  const url = new URL(providerUrl(env.NOMINATIM_BASE_URL, '/search'))
  url.searchParams.set('q', query)
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('limit', '3')
  url.searchParams.set('accept-language', 'ja')
  // CoolWalk Tokyo accepts arbitrary place names, but station names such as
  // "池袋駅" also exist outside Tokyo. Keep the search usable across Japan
  // while biasing ambiguous results toward the Tokyo metropolitan area.
  url.searchParams.set('countrycodes', 'jp')
  url.searchParams.set('viewbox', '139.0,36.2,140.3,34.9')
  const json = await fetchJson(url.toString(), {
    headers: {
      'User-Agent': 'CoolWalk-Tokyo/0.3 (private prototype)',
      'Referer': 'https://github.com/sangikousenuser/coolwalk-tokyo',
    },
    cf: { cacheEverything: true, cacheTtl: 86_400 },
  })
  const results = z.array(nominatimResultSchema).parse(json)
  const result = results[0]
  if (!result) throw new Error(`「${query}」の場所を特定できませんでした。`)
  return {
    label: result.display_name,
    coordinate: [Number(result.lon), Number(result.lat)],
  }
}

export async function resolveLocation(input: LocationInput, env: Cloudflare.Env): Promise<ResolvedLocation> {
  if ('query' in input) return geocodeQuery(input.query, env)
  return {
    label: input.label?.trim() || `${input.lat.toFixed(5)}, ${input.lng.toFixed(5)}`,
    coordinate: [input.lng, input.lat],
  }
}

async function fetchWalkingProfile(
  origin: Coordinate,
  destination: Coordinate,
  env: Cloudflare.Env,
  profile: 'standard' | 'shelter-friendly',
): Promise<LiveRouteCandidate[]> {
  const shelterFriendly = profile === 'shelter-friendly'
  const requestPayload = {
    locations: [
      { lat: origin[1], lon: origin[0] },
      { lat: destination[1], lon: destination[0] },
    ],
    costing: 'pedestrian',
    costing_options: {
      pedestrian: {
        use_ferry: 0,
        max_distance: 50,
        exclude_tunnels: false,
        ...(shelterFriendly
          ? {
              walkway_factor: 0.7,
              alley_factor: 0.8,
              step_penalty: 0,
              use_lit: 1,
            }
          : {}),
      },
    },
    alternates: 2,
    language: 'ja-JP',
    units: 'kilometers',
  }
  const url = new URL(providerUrl(env.VALHALLA_BASE_URL, '/route'))
  url.searchParams.set('json', JSON.stringify(requestPayload))
  const json = await fetchJson(url.toString(), {
    headers: { 'X-Client-Id': CLIENT_ID },
    cf: { cacheEverything: true, cacheTtl: 300 },
  }, MAX_JSON_BYTES, 8_000)
  const response = valhallaResponseSchema.parse(json)
  const trips = [response.trip, ...response.alternates.map(value => value.trip)]
  const candidates = trips.map((trip, index) => {
    const geometry = trip.legs.flatMap((leg, legIndex) => {
      const decoded = decodePolyline6(leg.shape)
      return legIndex === 0 ? decoded : decoded.slice(1)
    })
    return {
      id: index === 0 ? `valhalla-${profile}-primary` : `valhalla-${profile}-alternate-${index}`,
      geometry,
      distanceMeters: trip.summary.length * 1000,
      durationSeconds: trip.summary.time,
      maneuvers: trip.legs.flatMap(leg => leg.maneuvers.map(maneuver => ({
        beginShapeIndex: maneuver.begin_shape_index,
        instruction: maneuver.instruction,
        streetNames: maneuver.street_names,
      }))),
    } satisfies LiveRouteCandidate
  })
  return candidates.filter(candidate => candidate.geometry.length >= 2)
}

function osrmInstruction(type: string, modifier?: string): string {
  const direction = modifier ? ` ${modifier}` : ''
  return `${type}${direction}`
}

function routeDissimilarity(first: LiveRouteCandidate, second: LiveRouteCandidate): number {
  const pointCount = Math.min(14, first.geometry.length)
  if (pointCount === 0 || second.geometry.length < 2) return 1
  const points = Array.from({ length: pointCount }, (_, index) => {
    const geometryIndex = pointCount === 1
      ? 0
      : Math.round(index * (first.geometry.length - 1) / (pointCount - 1))
    return first.geometry[geometryIndex]
  }).filter((coordinate): coordinate is Coordinate => Boolean(coordinate))
  const sharedPoints = points.filter(point => matchPointToRoute(point, second.geometry).distanceToRoute <= 18).length
  return 1 - sharedPoints / Math.max(1, points.length)
}

function routeSeparation(first: LiveRouteCandidate, second: LiveRouteCandidate): number {
  return (routeDissimilarity(first, second) + routeDissimilarity(second, first)) / 2
}

function routesAreEquivalent(first: LiveRouteCandidate, second: LiveRouteCandidate): boolean {
  const distanceTolerance = Math.max(25, Math.min(first.distanceMeters, second.distanceMeters) * 0.02)
  return Math.abs(first.distanceMeters - second.distanceMeters) <= distanceTolerance
    && routeDissimilarity(first, second) <= 0.02
    && routeDissimilarity(second, first) <= 0.02
}

function deduplicateCandidates(candidates: LiveRouteCandidate[]): LiveRouteCandidate[] {
  return candidates.filter((candidate, index) => candidates.findIndex(
    other => routesAreEquivalent(candidate, other),
  ) === index)
}

function corridorWaypoints(
  origin: Coordinate,
  destination: Coordinate,
  side: -1 | 1,
  width: 'near' | 'wide',
): Coordinate[] {
  const latitudeScale = 111_320
  const longitudeScale = Math.max(1, latitudeScale * Math.cos((origin[1] + destination[1]) * Math.PI / 360))
  const deltaX = (destination[0] - origin[0]) * longitudeScale
  const deltaY = (destination[1] - origin[1]) * latitudeScale
  const directDistance = Math.max(1, Math.hypot(deltaX, deltaY))
  const unsignedOffset = width === 'wide'
    ? Math.min(360, Math.max(90, directDistance * 0.17))
    : Math.min(220, Math.max(45, directDistance * 0.10))
  const offsetMeters = unsignedOffset * side

  // Two control points keep the router inside a parallel walking corridor for
  // longer than a single V-shaped midpoint. The upstream walking graph still
  // decides the actual streets, so these candidates never cut through buildings.
  return [0.32, 0.68].map((fraction) => {
    const pointX = deltaX * fraction - deltaY / directDistance * offsetMeters
    const pointY = deltaY * fraction + deltaX / directDistance * offsetMeters
    return [
      origin[0] + pointX / longitudeScale,
      origin[1] + pointY / latitudeScale,
    ] satisfies Coordinate
  })
}

async function fetchOsrmRoute(
  coordinates: Coordinate[],
  env: Cloudflare.Env,
  primaryId: string,
  alternatives: boolean,
): Promise<LiveRouteCandidate[]> {
  // The routed-foot deployment selects its walking graph in the URL prefix;
  // OSRM's protocol profile segment remains "driving" for this public service.
  const coordinatePath = coordinates.map(coordinate => `${coordinate[0]},${coordinate[1]}`).join(';')
  const url = new URL(providerUrl(env.OSRM_FOOT_BASE_URL, `/route/v1/driving/${coordinatePath}`))
  url.searchParams.set('alternatives', alternatives ? '3' : 'false')
  url.searchParams.set('steps', 'true')
  url.searchParams.set('geometries', 'geojson')
  url.searchParams.set('overview', 'full')
  const json = await fetchJson(url.toString(), {
    headers: { 'User-Agent': 'CoolWalk-Tokyo/0.3 (private prototype)' },
    cf: { cacheEverything: true, cacheTtl: 300 },
  }, MAX_JSON_BYTES, 10_000)
  const response = osrmResponseSchema.parse(json)
  return response.routes.map((route, index) => {
    const geometry = route.geometry.coordinates as Coordinate[]
    const maneuvers = route.legs.flatMap(leg => leg.steps.map((step) => {
      const match = matchPointToRoute(step.maneuver.location, geometry)
      return {
        beginShapeIndex: Math.min(geometry.length - 1, match.segmentIndex + 1),
        instruction: osrmInstruction(step.maneuver.type, step.maneuver.modifier),
        streetNames: step.name ? [step.name] : [],
      }
    }))
    return {
      id: index === 0 ? primaryId : `${primaryId}-alternate-${index}`,
      geometry,
      distanceMeters: route.distance,
      durationSeconds: route.duration,
      maneuvers,
    } satisfies LiveRouteCandidate
  })
}

async function fetchOsrmWalkingCandidates(
  origin: Coordinate,
  destination: Coordinate,
  env: Cloudflare.Env,
): Promise<LiveRouteCandidate[]> {
  const requests = [
    {
      name: 'direct',
      promise: fetchOsrmRoute([origin, destination], env, 'osrm-foot-primary', true),
    },
    {
      name: 'corridor-near-left',
      promise: fetchOsrmRoute(
        [origin, ...corridorWaypoints(origin, destination, -1, 'near'), destination],
        env,
        'osrm-foot-corridor-near-left',
        false,
      ),
    },
    {
      name: 'corridor-near-right',
      promise: fetchOsrmRoute(
        [origin, ...corridorWaypoints(origin, destination, 1, 'near'), destination],
        env,
        'osrm-foot-corridor-near-right',
        false,
      ),
    },
    {
      name: 'corridor-wide-left',
      promise: fetchOsrmRoute(
        [origin, ...corridorWaypoints(origin, destination, -1, 'wide'), destination],
        env,
        'osrm-foot-corridor-wide-left',
        false,
      ),
    },
    {
      name: 'corridor-wide-right',
      promise: fetchOsrmRoute(
        [origin, ...corridorWaypoints(origin, destination, 1, 'wide'), destination],
        env,
        'osrm-foot-corridor-wide-right',
        false,
      ),
    },
  ]
  const results = await Promise.allSettled(requests.map(request => request.promise))
  const candidates = results.flatMap((result, index) => {
    if (result.status === 'fulfilled') return result.value
    console.warn(JSON.stringify({
      level: 'warn',
      provider: 'osrm-foot',
      request: requests[index]?.name,
      message: result.reason instanceof Error ? result.reason.message : String(result.reason),
    }))
    return []
  })
  const uniqueCandidates = deduplicateCandidates(candidates)
  if (uniqueCandidates.length === 0) throw new Error('OSRM walking route candidates are unavailable.')
  return uniqueCandidates
}

export async function fetchWalkingCandidates(
  origin: Coordinate,
  destination: Coordinate,
  env: Cloudflare.Env,
): Promise<LiveRouteCandidate[]> {
  const requests = [
    { provider: 'valhalla', profile: 'standard', promise: fetchWalkingProfile(origin, destination, env, 'standard') },
    { provider: 'valhalla', profile: 'shelter-friendly', promise: fetchWalkingProfile(origin, destination, env, 'shelter-friendly') },
    { provider: 'osrm-foot', profile: 'corridors', promise: fetchOsrmWalkingCandidates(origin, destination, env) },
  ] as const
  const results = await Promise.allSettled(requests.map(request => request.promise))
  const candidates = deduplicateCandidates(results.flatMap((result, index) => {
    if (result.status === 'fulfilled') return result.value
    const request = requests[index]
    console.warn(JSON.stringify({
      level: 'warn',
      provider: request?.provider,
      profile: request?.profile,
      message: result.reason instanceof Error ? result.reason.message : String(result.reason),
    }))
    return []
  }))
  // Score only candidates whose surrounding environment we also retrieve.
  // This avoids favouring an unqueried route merely because its buildings or
  // covered paths were absent from the Overpass result.
  return selectEnvironmentCandidates(candidates)
}

function parseBuildingHeight(tags: Record<string, string>): number {
  const height = Number.parseFloat(tags.height ?? '')
  if (Number.isFinite(height) && height > 1) return Math.min(350, height)
  const levels = Number.parseFloat(tags['building:levels'] ?? '')
  if (Number.isFinite(levels) && levels > 0) return Math.min(350, levels * 3)
  return 10
}

function overpassRouteLine(candidate: LiveRouteCandidate): string {
  const pointCount = Math.min(10, candidate.geometry.length)
  const selected = Array.from({ length: pointCount }, (_, index) => {
    const geometryIndex = pointCount === 1
      ? 0
      : Math.round(index * (candidate.geometry.length - 1) / (pointCount - 1))
    return candidate.geometry[geometryIndex]
  }).filter((coordinate): coordinate is Coordinate => Boolean(coordinate))
  return selected.map(coordinate => `${coordinate[1].toFixed(6)},${coordinate[0].toFixed(6)}`).join(',')
}

function selectEnvironmentCandidates(candidates: LiveRouteCandidate[], maximum = 4): LiveRouteCandidate[] {
  const shortestDistance = Math.min(...candidates.map(candidate => candidate.distanceMeters))
  const eligible = candidates
    .filter(candidate => candidate.distanceMeters <= shortestDistance * 1.2 + 0.1)
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
  const first = eligible[0]
  if (!first) return []
  const selected = [first]
  while (selected.length < Math.min(maximum, eligible.length)) {
    const remaining = eligible.filter(candidate => !selected.includes(candidate))
    const meaningfullyDifferent = remaining.filter(candidate => (
      selected.every(value => routeSeparation(candidate, value) >= 0.12)
    ))
    const candidatePool = meaningfullyDifferent.length > 0 ? meaningfullyDifferent : remaining
    const next = candidatePool.sort((a, b) => {
      const aDiversity = Math.min(...selected.map(value => routeSeparation(a, value)))
      const bDiversity = Math.min(...selected.map(value => routeSeparation(b, value)))
      return bDiversity - aDiversity || a.distanceMeters - b.distanceMeters
    })[0]
    if (!next) break
    selected.push(next)
  }
  return selected
}

function shelteredKind(tags: Record<string, string>): LiveShelteredPath['kind'] {
  const layer = Number.parseFloat(tags.layer ?? tags.level ?? '0')
  if (tags.location === 'underground' || (Number.isFinite(layer) && layer < 0)
    || (tags.tunnel && tags.tunnel !== 'no' && tags.tunnel !== 'building_passage')) {
    return 'underground'
  }
  if (tags.indoor === 'yes' || tags.tunnel === 'building_passage') return 'indoor'
  return 'covered'
}

function isShelteredWay(tags: Record<string, string>): boolean {
  return Boolean(tags.highway)
    && (tags.covered === 'yes' || tags.indoor === 'yes' || tags.location === 'underground'
      || Boolean(tags.tunnel && tags.tunnel !== 'no'))
}

async function queryOverpass(query: string, endpoint: string): Promise<z.infer<typeof overpassResponseSchema>> {
  const url = new URL(providerUrl(endpoint, '/interpreter'))
  url.searchParams.set('data', query)
  const json = await fetchJson(url.toString(), {
    headers: {
      'User-Agent': 'CoolWalk-Tokyo/0.3 (private prototype)',
    },
    // Environment geometry is independent of the selected time. A cached GET
    // prevents every time-slider change from repeating an expensive query.
    cf: { cacheEverything: true, cacheTtl: 3_600 },
  }, MAX_JSON_BYTES, 16_000)
  return overpassResponseSchema.parse(json)
}

async function queryOverpassWithFallback(
  query: string,
  endpoints: string[],
  category: 'buildings' | 'trees' | 'shelter' | 'facilities',
  part: number,
): Promise<z.infer<typeof overpassResponseSchema> | undefined> {
  for (const endpoint of endpoints) {
    try {
      return await queryOverpass(query, endpoint)
    } catch (error) {
      console.warn(JSON.stringify({
        level: 'warn',
        provider: 'overpass',
        endpoint,
        category,
        part,
        message: error instanceof Error ? error.message : String(error),
      }))
    }
  }
  return undefined
}

function elementCoordinate(element: z.infer<typeof overpassResponseSchema>['elements'][number]): Coordinate | undefined {
  if (element.lat !== undefined && element.lon !== undefined) return [element.lon, element.lat]
  if (element.center) return [element.center.lon, element.center.lat]
  if (!element.geometry?.length) return undefined
  const total = element.geometry.reduce((sum, point) => ({
    lat: sum.lat + point.lat,
    lon: sum.lon + point.lon,
  }), { lat: 0, lon: 0 })
  return [total.lon / element.geometry.length, total.lat / element.geometry.length]
}

function normalizedFacilityName(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('ja-JP').replace(/[\s　・・ー‐-―−-]/g, '')
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]
    if (character === '"') {
      if (quoted && text[index + 1] === '"') {
        field += '"'
        index += 1
      } else {
        quoted = !quoted
      }
    } else if (character === ',' && !quoted) {
      row.push(field)
      field = ''
    } else if ((character === '\n' || character === '\r') && !quoted) {
      if (character === '\r' && text[index + 1] === '\n') index += 1
      row.push(field)
      if (row.some(value => value.length > 0)) rows.push(row)
      row = []
      field = ''
    } else {
      field += character ?? ''
    }
  }
  row.push(field)
  if (row.some(value => value.length > 0)) rows.push(row)
  return rows
}

async function fetchOfficialCoolSpotNames(): Promise<Set<string>> {
  const response = await fetch('https://wbgt.metro.tokyo.lg.jp/assets/data/coolshare.csv', {
    headers: { 'User-Agent': 'CoolWalk-Tokyo/0.3 (private prototype)' },
    cf: { cacheEverything: true, cacheTtl: 21_600 },
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new Error(`Tokyo cool spot dataset failed with ${response.status}.`)
  const text = await response.text()
  if (text.length * 2 > MAX_JSON_BYTES) throw new Error('Tokyo cool spot dataset is larger than allowed.')
  const rows = parseCsvRows(text.replace(/^\uFEFF/, ''))
  return new Set(rows.slice(1).map(row => normalizedFacilityName(row[1] ?? '')).filter(Boolean))
}

async function fetchTokyoWaterStations(
  center: Coordinate,
  radiusMeters: number,
): Promise<NearbyFacility[]> {
  const latitudeDelta = radiusMeters / 111_320
  const longitudeDelta = radiusMeters / Math.max(1, 111_320 * Math.cos(center[1] * Math.PI / 180))
  const body = {
    column: ['緯度', '経度', '施設名称', '所在地', '水飲み栓設置場所', '入場料等', 'タイプ'],
    searchCondition: {
      numericAndSearch: [
        { column: '緯度', relationship: 'ge', condition: center[1] - latitudeDelta },
        { column: '緯度', relationship: 'le', condition: center[1] + latitudeDelta },
        { column: '経度', relationship: 'ge', condition: center[0] - longitudeDelta },
        { column: '経度', relationship: 'le', condition: center[0] + longitudeDelta },
      ],
    },
  }
  const json = await fetchJson(
    'https://service.api.metro.tokyo.lg.jp/api/t000019d0000000003-b502aeff51a15dabe9e8da0bc18f0928-0/json?limit=200',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      cf: { cacheEverything: true, cacheTtl: 3_600 },
    },
    MAX_JSON_BYTES,
    12_000,
  )
  return tokyoWaterResponseSchema.parse(json).hits
    .map((hit): NearbyFacility => ({
      id: `tokyo-water-${hit.row}`,
      kind: 'drinking_water',
      name: hit.施設名称,
      coordinate: [hit.経度, hit.緯度],
      source: '東京都水道局',
      detail: [hit.所在地, hit.水飲み栓設置場所, hit.タイプ, hit.入場料等].filter(Boolean).join(' / '),
    }))
    .filter(facility => distanceMeters(center, facility.coordinate) <= radiusMeters)
}

export async function fetchNearbyFacilities(
  center: Coordinate,
  radiusMeters: number,
  env: Cloudflare.Env,
): Promise<NearbyFacilitiesResult> {
  const endpoints = [...new Set([
    env.OVERPASS_BASE_URL,
    env.OVERPASS_FALLBACK_BASE_URL,
  ].filter(Boolean))]
  const [overpassResult, waterResult, officialNamesResult] = await Promise.allSettled([
    queryOverpassWithFallback(
      `[out:json][timeout:14];(`
      + `nwr["amenity"="drinking_water"](around:${radiusMeters},${center[1]},${center[0]});`
      + `nwr["leisure"="park"](around:${radiusMeters},${center[1]},${center[0]});`
      + `nwr["amenity"~"^(library|community_centre|townhall)$"](around:${radiusMeters},${center[1]},${center[0]});`
      + `nwr["amenity"~"^(mist_spraying_cooler|fountain)$"](around:${radiusMeters},${center[1]},${center[0]});`
      + `nwr["fountain"="splash_pad"](around:${radiusMeters},${center[1]},${center[0]});`
      + `nwr["playground"="splash_pad"](around:${radiusMeters},${center[1]},${center[0]});`
      + `);out tags center geom 450;`,
      endpoints,
      'facilities',
      1,
    ),
    fetchTokyoWaterStations(center, radiusMeters),
    fetchOfficialCoolSpotNames(),
  ])
  const warnings: string[] = []
  if (overpassResult.status === 'rejected' || !overpassResult.value) warnings.push('OpenStreetMapの周辺施設を取得できませんでした。')
  if (waterResult.status === 'rejected') warnings.push('東京都水道局の給水スポットを取得できませんでした。')
  if (officialNamesResult.status === 'rejected') warnings.push('東京都のクールスポット登録と照合できませんでした。')
  const officialNames = officialNamesResult.status === 'fulfilled' ? officialNamesResult.value : new Set<string>()
  const osmFacilities = (overpassResult.status === 'fulfilled' ? overpassResult.value?.elements ?? [] : [])
    .flatMap((element): NearbyFacility[] => {
      const coordinate = elementCoordinate(element)
      if (!coordinate || distanceMeters(center, coordinate) > radiusMeters) return []
      const name = element.tags.name || element.tags['name:ja'] || '名称未登録'
      const amenity = element.tags.amenity
      let kind: NearbyFacility['kind'] | undefined
      if (amenity === 'drinking_water') kind = 'drinking_water'
      else if (element.tags.leisure === 'park') kind = 'park'
      else if (amenity === 'mist_spraying_cooler' || amenity === 'fountain'
        || element.tags.fountain === 'splash_pad' || element.tags.playground === 'splash_pad') kind = 'mist'
      else if (['library', 'community_centre', 'townhall'].includes(amenity ?? '')
        && officialNames.has(normalizedFacilityName(name))) kind = 'cool_spot'
      if (!kind) return []
      return [{
        id: `osm-${element.type}-${element.id}-${kind}`,
        kind,
        name,
        coordinate,
        source: kind === 'cool_spot' ? '東京都熱中症対策ポータル / OpenStreetMap' : 'OpenStreetMap',
        detail: kind === 'cool_spot'
          ? '東京都の公式一覧とOpenStreetMap上の施設名を照合'
          : element.tags.description,
        website: element.tags.website,
      }]
    })
  const facilities = [...(waterResult.status === 'fulfilled' ? waterResult.value : []), ...osmFacilities]
    .filter((facility, index, all) => all.findIndex(value => value.id === facility.id) === index)
    .sort((a, b) => distanceMeters(center, a.coordinate) - distanceMeters(center, b.coordinate))
    .slice(0, 180)
  return { facilities, warnings }
}

export async function fetchLiveEnvironment(
  candidates: LiveRouteCandidate[],
  env: Cloudflare.Env,
): Promise<LiveEnvironmentResult> {
  const routeLines = selectEnvironmentCandidates(candidates)
    .map(overpassRouteLine)
    .filter(Boolean)
  if (routeLines.length === 0) return { buildings: [], treeCoordinates: [], shelteredPaths: [] }
  const endpoints = [...new Set([
    env.OVERPASS_BASE_URL,
    env.OVERPASS_FALLBACK_BASE_URL,
  ].filter(Boolean))]
  const treeClauses = routeLines.map(line => `node["natural"="tree"](around:22,${line});`).join('')
  const shelterClauses = routeLines.flatMap(line => [
    `way["highway"~"^(footway|pedestrian|steps|path|corridor)$"]["tunnel"](around:10,${line});`,
    `way["highway"~"^(footway|pedestrian|steps|path|corridor)$"]["covered"="yes"](around:10,${line});`,
    `way["highway"~"^(footway|pedestrian|steps|path|corridor)$"]["indoor"="yes"](around:10,${line});`,
    `way["highway"~"^(footway|pedestrian|steps|path|corridor)$"]["location"="underground"](around:10,${line});`,
  ]).join('')
  // Building geometry is the largest response and a query spanning four route
  // corridors frequently times out. Query two corridors at a time so one slow
  // area cannot erase every predicted shadow from the result.
  const buildingRequests = Array.from({ length: Math.ceil(routeLines.length / 2) }, (_, index) => {
    const buildingClauses = routeLines
      .slice(index * 2, index * 2 + 2)
      .map(line => `way["building"](around:24,${line});`)
      .join('')
    return {
      category: 'buildings' as const,
      part: index + 1,
      query: `[out:json][timeout:14];(${buildingClauses});out tags geom 400;`,
    }
  })
  const categoryRequests: Array<{
    category: 'buildings' | 'trees' | 'shelter'
    part: number
    query: string
  }> = [
    ...buildingRequests,
    {
      category: 'trees' as const,
      part: 1,
      query: `[out:json][timeout:14];(${treeClauses});out tags geom 350;`,
    },
    {
      category: 'shelter' as const,
      part: 1,
      query: `[out:json][timeout:14];(${shelterClauses});out tags geom 300;`,
    },
  ]
  const categoryResponses = await Promise.all(categoryRequests.map((request, index) => {
    // Spread simultaneous category requests across both public endpoints. If an
    // endpoint fails, the same request still retries against the other one.
    const endpointOffset = index % endpoints.length
    const requestEndpoints = [
      ...endpoints.slice(endpointOffset),
      ...endpoints.slice(0, endpointOffset),
    ]
    return queryOverpassWithFallback(request.query, requestEndpoints, request.category, request.part)
  }))
  const elements = categoryResponses
    .flatMap(response => response?.elements ?? [])
    .filter((element, index, all) => all.findIndex(
      value => value.type === element.type && value.id === element.id,
    ) === index)
  const buildings = elements.flatMap((element) => {
    if (element.type !== 'way' || !element.tags.building
      || !element.geometry || element.geometry.length < 3) return []
    const ring = element.geometry.map(point => [point.lon, point.lat] as Coordinate)
    const first = ring[0]
    const last = ring.at(-1)
    if (first && last && (first[0] !== last[0] || first[1] !== last[1])) ring.push(first)
    return [{ id: `osm-building-${element.id}`, height: parseBuildingHeight(element.tags), ring }]
  }).slice(0, 400)
  const treeCoordinates = elements.flatMap((element) => {
    if (element.type !== 'node' || element.tags.natural !== 'tree'
      || element.lat === undefined || element.lon === undefined) return []
    return [[element.lon, element.lat] as Coordinate]
  }).slice(0, 350)
  const shelteredPaths = elements.flatMap((element) => {
    if (element.type !== 'way' || !element.geometry || element.geometry.length < 2
      || !isShelteredWay(element.tags)) return []
    return [{
      id: `osm-shelter-${element.id}`,
      kind: shelteredKind(element.tags),
      geometry: element.geometry.map(point => [point.lon, point.lat] as Coordinate),
    } satisfies LiveShelteredPath]
  }).filter((path, index, all) => all.findIndex(value => value.id === path.id) === index).slice(0, 300)
  console.info(JSON.stringify({
    event: 'overpass_environment_result',
    queries: categoryRequests.map((request, index) => ({
      category: request.category,
      part: request.part,
      elements: categoryResponses[index]?.elements.length ?? 0,
    })),
    buildings: buildings.length,
    trees: treeCoordinates.length,
    shelteredPaths: shelteredPaths.length,
  }))
  return { buildings, treeCoordinates, shelteredPaths }
}

export function validateRouteDistance(origin: Coordinate, destination: Coordinate): void {
  const distance = distanceMeters(origin, destination)
  if (distance < 25) throw new Error('出発地と目的地が近すぎます。25m以上離して指定してください。')
  if (distance > 25_000) throw new Error('徒歩ルートは直線距離25km以内で指定してください。')
}
