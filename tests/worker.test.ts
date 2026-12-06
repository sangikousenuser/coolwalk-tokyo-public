import { afterEach, describe, expect, it, vi } from 'vitest'
import { app } from '../worker/src/index'
import { fetchLiveEnvironment } from '../worker/src/providers'
import type { Coordinate, LiveRouteCandidate } from '../shared/types'

const env = {
  DATASET_VERSION: 'osm-live-2026-08',
  NOMINATIM_BASE_URL: 'https://nominatim.openstreetmap.org',
  VALHALLA_BASE_URL: 'https://valhalla1.openstreetmap.de',
  OSRM_FOOT_BASE_URL: 'https://routing.openstreetmap.de/routed-foot',
  OVERPASS_BASE_URL: 'https://overpass-api.de/api',
  OVERPASS_FALLBACK_BASE_URL: 'https://overpass.kumi.systems/api',
  GIS_BUCKET: {} as R2Bucket,
} satisfies Cloudflare.Env

const primaryGeometry: Coordinate[] = [[139.70, 35.69], [139.695, 35.692], [139.69, 35.69]]
const alternateGeometry: Coordinate[] = [[139.70, 35.69], [139.695, 35.688], [139.69, 35.69]]

function candidate(id: string, geometry: Coordinate[], distanceMeters: number): LiveRouteCandidate {
  return { id, geometry, distanceMeters, durationSeconds: distanceMeters * 0.78, maneuvers: [] }
}

function installOverpassMock(): void {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input : input.url)
    if (!['overpass-api.de', 'overpass.kumi.systems'].includes(url.hostname)) {
      throw new Error(`Unexpected provider URL: ${url}`)
    }
    return Response.json({ elements: [
      { type: 'way', id: 1, tags: { building: 'yes', height: '30' }, geometry: [
        { lon: 139.696, lat: 35.6885 }, { lon: 139.694, lat: 35.6885 },
        { lon: 139.694, lat: 35.6895 }, { lon: 139.696, lat: 35.6895 },
        { lon: 139.696, lat: 35.6885 },
      ] },
      { type: 'node', id: 2, lat: 35.688, lon: 139.695, tags: { natural: 'tree' } },
      { type: 'way', id: 3, tags: { highway: 'footway', tunnel: 'yes', layer: '-1' }, geometry: [
        { lon: 139.70, lat: 35.69 }, { lon: 139.695, lat: 35.688 }, { lon: 139.69, lat: 35.69 },
      ] },
    ] })
  }))
}

afterEach(() => vi.unstubAllGlobals())

describe('CoolWalk Worker API', () => {
  it('returns the browser-restricted Google Maps configuration', async () => {
    const response = await app.request('/api/maps/config', {}, {
      ...env,
      GOOGLE_MAPS_BROWSER_KEY: 'test-browser-key',
      GOOGLE_MAPS_MAP_ID: 'test-map-id',
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ apiKey: 'test-browser-key', mapId: 'test-map-id' })
    expect(response.headers.get('cache-control')).toBe('public, max-age=300')
  })

  it('reports a missing Google Maps key without exposing a fallback map', async () => {
    const response = await app.request('/api/maps/config', {}, env)
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'Google Maps APIキーが設定されていません。' })
  })

  it('returns independently categorized display-only facilities from Tokyo and OSM open data', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input : input.url)
      if (url.hostname === 'service.api.metro.tokyo.lg.jp') {
        return Response.json({ hits: [{
          row: 7,
          緯度: 35.6901,
          経度: 139.7501,
          施設名称: '東京都水飲み栓',
          所在地: '千代田区',
          水飲み栓設置場所: '1階',
          入場料等: '',
          タイプ: 'ボトルディスペンサー型',
        }] })
      }
      if (url.hostname === 'wbgt.metro.tokyo.lg.jp') {
        return new Response('\uFEFF区市町村名,施設名称,住所\n千代田区,千代田区役所,千代田区九段南1丁目2-1\n')
      }
      if (['overpass-api.de', 'overpass.kumi.systems'].includes(url.hostname)) {
        return Response.json({ elements: [
          { type: 'node', id: 10, lat: 35.6902, lon: 139.7502, tags: { amenity: 'drinking_water', name: '公共水飲み場' } },
          { type: 'way', id: 11, center: { lat: 35.6903, lon: 139.7503 }, tags: { leisure: 'park', name: 'テスト公園' } },
          { type: 'node', id: 12, lat: 35.6904, lon: 139.7504, tags: { amenity: 'library', name: '千代田区役所' } },
          { type: 'node', id: 13, lat: 35.6905, lon: 139.7505, tags: { amenity: 'mist_spraying_cooler', name: 'ミストゲート' } },
        ] })
      }
      throw new Error(`Unexpected provider URL: ${url}`)
    }))

    const response = await app.request('/api/facilities?lat=35.69&lng=139.75&radius=1200', {}, env)
    expect(response.status).toBe(200)
    const body = await response.json() as {
      facilities: Array<{ kind: string; source: string }>
      attribution: string[]
      radiusMeters: number
    }
    expect(new Set(body.facilities.map(facility => facility.kind))).toEqual(new Set([
      'drinking_water', 'park', 'cool_spot', 'mist',
    ]))
    expect(body.facilities.some(facility => facility.source === '東京都水道局')).toBe(true)
    expect(body.attribution).toContain('© OpenStreetMap contributors')
    expect(body.radiusMeters).toBe(1_200)
    expect(response.headers.get('cache-control')).toContain('max-age=900')
  })

  it('keeps the Google baseline and selects a distinct sheltered CoolWalk candidate', async () => {
    installOverpassMock()
    const response = await app.request('/api/plan', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        origin: { lat: 35.69, lng: 139.70, label: '御茶ノ水駅' },
        destination: { lat: 35.69, lng: 139.69, label: '東京ドーム' },
        datetime: '2026-08-22T15:30:00+09:00',
        maxDetourRatio: 1.2,
        baselineCandidateId: 'google-shortest',
        routingCandidates: [
          candidate('google-shortest', primaryGeometry, 1_000),
          candidate('google-corridor-right', alternateGeometry, 1_100),
        ],
      }),
    }, env)
    expect(response.status).toBe(200)
    const body = await response.json() as {
      dataMode: string
      constraints: { satisfied: boolean }
      shortestRoute: { id: string; name: string }
      coolWalkRoute: { id: string; summary: { shelteredDistanceMeters: number } }
      routingProviders: { shortest: string }
    }
    expect(body.dataMode).toBe('google-routes-osm')
    expect(body.shortestRoute).toMatchObject({ id: 'google-shortest', name: 'Google最短ルート' })
    expect(body.coolWalkRoute.id).toBe('google-corridor-right')
    expect(body.coolWalkRoute.summary.shelteredDistanceMeters).toBeGreaterThan(0)
    expect(body.constraints.satisfied).toBe(true)
    expect(body.routingProviders.shortest).toBe('Google Routes')
    expect(response.headers.get('x-request-id')).toBeTruthy()
  })

  it('rejects a Google route whose endpoint does not match the requested location', async () => {
    const response = await app.request('/api/plan', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        origin: { lat: 35.69, lng: 139.70 },
        destination: { lat: 35.69, lng: 139.69 },
        datetime: '2026-08-22T15:30:00+09:00',
        baselineCandidateId: 'google-shortest',
        routingCandidates: [
          candidate('google-shortest', [[139.80, 35.80], [139.81, 35.81]], 1_000),
          candidate('google-alternate-1', alternateGeometry, 1_100),
        ],
      }),
    }, env)
    expect(response.status).toBe(502)
  })

  it.each(['/api/geocode?q=御茶ノ水', '/api/routes/shortest', '/api/routes/coolwalk', '/api/navigation/reroute'])(
    'deprecates the former public OSM routing endpoint %s',
    async (path) => {
      const response = await app.request(path, { method: path.startsWith('/api/geocode') ? 'GET' : 'POST' }, env)
      expect(response.status).toBe(410)
    },
  )

  it('splits building lookups across route corridors so one timeout cannot remove all shadows', async () => {
    const candidates = [
      candidate('shortest', [[139.70, 35.69], [139.695, 35.6900], [139.69, 35.69]], 1_000),
      candidate('north-near', [[139.70, 35.69], [139.695, 35.6920], [139.69, 35.69]], 1_070),
      candidate('south-near', [[139.70, 35.69], [139.695, 35.6880], [139.69, 35.69]], 1_080),
      candidate('north-wide', [[139.70, 35.69], [139.695, 35.6940], [139.69, 35.69]], 1_160),
    ]
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ elements: [] })))
    await fetchLiveEnvironment(candidates, env)
    const urls = vi.mocked(fetch).mock.calls.map(([input]) => new URL(typeof input === 'string' ? input : input instanceof URL ? input : input.url))
    const buildingUrls = urls.filter(url => (url.searchParams.get('data') ?? '').includes('way["building"]'))
    expect(buildingUrls).toHaveLength(2)
    expect(new Set(buildingUrls.map(url => url.hostname)).size).toBe(2)
  })

  it('rejects invalid coordinates on the active planning endpoint', async () => {
    const response = await app.request('/api/plan', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ origin: { lat: 200, lng: 139 }, destination: { lat: 35, lng: 139 } }),
    }, env)
    expect(response.status).toBe(400)
  })
})
