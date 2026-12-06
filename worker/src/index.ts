import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import { createLiveRouteResponse } from '../../shared/live-routing'
import { distanceMeters } from '../../shared/geo'
import type { RouteResponse } from '../../shared/types'
import {
  fetchNearbyFacilities,
  fetchLiveEnvironment,
  resolveLocation,
  validateRouteDistance,
  type LocationInput,
} from './providers'

type Bindings = Cloudflare.Env & {
  GOOGLE_MAPS_BROWSER_KEY?: string
  GOOGLE_MAPS_MAP_ID?: string
}

type Variables = {
  requestId: string
}

const locationInputSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  label: z.string().trim().max(160).optional(),
})

const routeCandidateSchema = z.object({
  id: z.string().trim().min(1).max(80),
  geometry: z.array(z.tuple([
    z.number().min(-180).max(180),
    z.number().min(-90).max(90),
  ])).min(2).max(8_000),
  distanceMeters: z.number().positive().max(50_000),
  durationSeconds: z.number().positive().max(86_400),
  maneuvers: z.array(z.object({
    beginShapeIndex: z.number().int().nonnegative(),
    instruction: z.string().max(500),
    streetNames: z.array(z.string().max(160)).max(8),
  })).max(500),
  warnings: z.array(z.string().max(500)).max(10).optional(),
})

const planRequestSchema = z.object({
  origin: locationInputSchema,
  destination: locationInputSchema,
  datetime: z.iso.datetime({ offset: true }),
  maxDetourRatio: z.number().min(1).max(1.5).default(1.2),
  baselineCandidateId: z.string().trim().min(1).max(80),
  routingCandidates: z.array(routeCandidateSchema).min(2).max(8),
})

const facilitiesQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radius: z.coerce.number().int().min(200).max(5_000).default(1_500),
})

async function planLiveRoutes(
  originInput: LocationInput,
  destinationInput: LocationInput,
  datetime: string,
  maxDetourRatio: number,
  baselineCandidateId: string,
  routingCandidates: z.infer<typeof routeCandidateSchema>[],
  env: Cloudflare.Env,
): Promise<RouteResponse> {
  const [origin, destination] = await Promise.all([
    resolveLocation(originInput, env),
    resolveLocation(destinationInput, env),
  ])
  validateRouteDistance(origin.coordinate, destination.coordinate)
  if (!routingCandidates.some(candidate => candidate.id === baselineCandidateId)) {
    throw new Error('Google最短ルートの基準候補が見つかりません。')
  }
  for (const candidate of routingCandidates) {
    const first = candidate.geometry[0]
    const last = candidate.geometry.at(-1)
    if (!first || !last
      || distanceMeters(first, origin.coordinate) > 250
      || distanceMeters(last, destination.coordinate) > 250) {
      throw new Error('Googleルート候補の端点が検索地点と一致しません。')
    }
  }
  const environment = await fetchLiveEnvironment(routingCandidates, env)
  return createLiveRouteResponse({
    generatedAt: new Date(datetime),
    origin,
    destination,
    candidates: routingCandidates,
    baselineCandidateId,
    buildings: environment.buildings,
    treeCoordinates: environment.treeCoordinates,
    shelteredPaths: environment.shelteredPaths,
    maxDetourRatio,
  })
}

export const app = new Hono<{ Bindings: Bindings; Variables: Variables }>()

app.use('*', cors({
  origin: '*',
  allowMethods: ['GET', 'POST', 'OPTIONS'],
  allowHeaders: ['Content-Type'],
  maxAge: 86_400,
}))

app.use('*', async (context, next) => {
  const requestId = crypto.randomUUID()
  context.set('requestId', requestId)
  await next()
  context.header('x-request-id', requestId)
})

app.get('/health', context => context.json({
  status: 'ok',
  service: 'coolwalk-tokyo-api',
  datasetVersion: context.env.DATASET_VERSION,
  requestId: context.get('requestId'),
}))

app.get('/api/maps/config', (context) => {
  const apiKey = context.env.GOOGLE_MAPS_BROWSER_KEY?.trim()
  if (!apiKey) {
    return context.json({ error: 'Google Maps APIキーが設定されていません。' }, 503)
  }
  context.header('cache-control', 'public, max-age=300')
  return context.json({
    apiKey,
    mapId: context.env.GOOGLE_MAPS_MAP_ID?.trim() || undefined,
  })
})

app.get('/api/facilities', zValidator('query', facilitiesQuerySchema), async (context) => {
  const input = context.req.valid('query')
  try {
    const center: [number, number] = [input.lng, input.lat]
    const result = await fetchNearbyFacilities(center, input.radius, context.env)
    context.header('cache-control', 'public, max-age=900, stale-while-revalidate=3600')
    return context.json({
      generatedAt: new Date().toISOString(),
      center,
      radiusMeters: input.radius,
      facilities: result.facilities,
      warnings: result.warnings,
      attribution: ['東京都水道局 CC BY 4.0', '東京都熱中症対策ポータル', '© OpenStreetMap contributors'],
      requestId: context.get('requestId'),
    })
  } catch (error) {
    return context.json({ error: error instanceof Error ? error.message : '周辺施設の取得に失敗しました。' }, 502)
  }
})

app.post('/api/plan', zValidator('json', planRequestSchema), async (context) => {
  const input = context.req.valid('json')
  try {
    const response = await planLiveRoutes(
      input.origin,
      input.destination,
      input.datetime,
      input.maxDetourRatio,
      input.baselineCandidateId,
      input.routingCandidates,
      context.env,
    )
    return context.json({
      ...response,
      constraints: {
        maxDetourRatio: input.maxDetourRatio,
        satisfied: response.coolWalkRoute.summary.distanceMeters
          <= response.shortestRoute.summary.distanceMeters * input.maxDetourRatio,
      },
      providers: {
        geocoding: 'Google Places / Google Routes',
        routing: 'Google Routes',
        environment: response.environmentMode,
      },
      requestId: context.get('requestId'),
    })
  } catch (error) {
    return context.json({ error: error instanceof Error ? error.message : 'ルート検索に失敗しました。' }, 502)
  }
})

app.get('/api/geocode', context => context.json({
  error: 'このAPIは廃止されました。Google Placesの検索候補を使用してください。',
  requestId: context.get('requestId'),
}, 410))

for (const path of ['/api/routes/shortest', '/api/routes/coolwalk', '/api/navigation/reroute']) {
  app.post(path, context => context.json({
    error: 'このAPIは廃止されました。Google Routesで候補を取得する画面の検索機能を使用してください。',
    requestId: context.get('requestId'),
  }, 410))
}

app.get('/api/data/mesh/:mesh', async context => {
  const mesh = context.req.param('mesh')
  if (!/^\d{6,10}$/.test(mesh)) {
    return context.json({ error: 'mesh must be a 6-10 digit Japanese standard mesh code.' }, 400)
  }
  const object = await context.env.GIS_BUCKET.get(`plateau/buildings/${mesh}.geojson`)
  if (!object) return context.json({ error: 'Mesh not found.' }, 404)
  const headers = new Headers()
  object.writeHttpMetadata(headers)
  headers.set('etag', object.httpEtag)
  headers.set('cache-control', 'public, max-age=86400')
  return new Response(object.body, { headers })
})

app.notFound(context => context.json({ error: 'Not found.', requestId: context.get('requestId') }, 404))

app.onError((error, context) => {
  console.error(JSON.stringify({
    level: 'error',
    requestId: context.get('requestId'),
    path: context.req.path,
    message: error.message,
  }))
  return context.json({ error: 'Internal server error.', requestId: context.get('requestId') }, 500)
})

export default app
