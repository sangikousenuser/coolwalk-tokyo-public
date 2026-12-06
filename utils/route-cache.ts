import type { RouteResponse } from '~/shared/types'

const CACHE_NAME_PREFIX = 'coolwalk-route-results-v'
const CACHE_VERSION = 5
const CACHE_TTL_MS = 6 * 60 * 60 * 1_000
const MAX_CACHE_ENTRIES = 8
const memoryCache = new Map<string, { cachedAt: number; response: RouteResponse }>()

function cacheKey(input: unknown): string {
  return JSON.stringify({ version: CACHE_VERSION, input })
}

export async function readRouteCache(input: unknown): Promise<RouteResponse | undefined> {
  if (!import.meta.client) return undefined
  const key = cacheKey(input)
  const cached = memoryCache.get(key)
  if (!cached) return undefined
  if (Date.now() - cached.cachedAt > CACHE_TTL_MS) {
    memoryCache.delete(key)
    return undefined
  }
  return structuredClone(cached.response)
}

export async function writeRouteCache(input: unknown, routeResponse: RouteResponse): Promise<void> {
  if (!import.meta.client) return
  const key = cacheKey(input)
  memoryCache.delete(key)
  memoryCache.set(key, { cachedAt: Date.now(), response: structuredClone(routeResponse) })
  for (const staleKey of [...memoryCache.keys()].slice(0, Math.max(0, memoryCache.size - MAX_CACHE_ENTRIES))) {
    memoryCache.delete(staleKey)
  }
}

export async function clearRouteCache(): Promise<number> {
  if (!import.meta.client) return 0
  const memoryEntries = memoryCache.size
  memoryCache.clear()
  if (!('caches' in window)) return memoryEntries
  try {
    const cacheNames = (await caches.keys()).filter(name => name.startsWith(CACHE_NAME_PREFIX))
    const entryCounts = await Promise.all(cacheNames.map(async (cacheName) => {
      const cache = await caches.open(cacheName)
      return (await cache.keys()).length
    }))
    await Promise.all(cacheNames.map(cacheName => caches.delete(cacheName)))
    return memoryEntries + entryCounts.reduce((total, count) => total + count, 0)
  } catch {
    return memoryEntries
  }
}
