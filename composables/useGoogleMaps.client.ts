import { importLibrary, setOptions } from '@googlemaps/js-api-loader'

interface MapsConfig {
  apiKey: string
  mapId?: string
}

let loaderConfigured = false
let configPromise: Promise<MapsConfig> | undefined
let mapsLibraryPromise: Promise<google.maps.MapsLibrary> | undefined
let placesLibraryPromise: Promise<google.maps.PlacesLibrary> | undefined
let routesLibraryPromise: Promise<google.maps.RoutesLibrary> | undefined

export function useGoogleMaps() {
  const runtimeConfig = useRuntimeConfig()

  function apiEndpoint(path: string): string {
    const base = String(runtimeConfig.public.coolwalkApiBase ?? '').replace(/\/$/, '')
    return `${base}${path}`
  }

  async function fetchMapsConfig(): Promise<MapsConfig> {
    const response = await fetch(apiEndpoint('/api/maps/config'))
    const json = await response.json() as Partial<MapsConfig> & { error?: string }
    if (!response.ok || !json.apiKey) {
      throw new Error(json.error || 'Google Mapsの設定取得に失敗しました。')
    }
    return { apiKey: json.apiKey, ...(json.mapId ? { mapId: json.mapId } : {}) }
  }

  async function configureLoader(): Promise<MapsConfig> {
    configPromise ??= fetchMapsConfig()
    let config: MapsConfig
    try {
      config = await configPromise
    } catch (error) {
      configPromise = undefined
      throw error
    }
    if (!loaderConfigured) {
      setOptions({
        key: config.apiKey,
        v: 'weekly',
        language: 'ja',
        region: 'JP',
        authReferrerPolicy: 'origin',
        ...(config.mapId ? { mapIds: [config.mapId] } : {}),
      })
      loaderConfigured = true
    }
    return config
  }

  async function loadMapsLibrary(): Promise<{ config: MapsConfig; library: google.maps.MapsLibrary }> {
    const config = await configureLoader()
    mapsLibraryPromise ??= importLibrary('maps')
    try {
      return { config, library: await mapsLibraryPromise }
    } catch (error) {
      mapsLibraryPromise = undefined
      throw error
    }
  }

  async function loadPlacesLibrary(): Promise<google.maps.PlacesLibrary> {
    await configureLoader()
    placesLibraryPromise ??= importLibrary('places')
    try {
      return await placesLibraryPromise
    } catch (error) {
      placesLibraryPromise = undefined
      throw error
    }
  }

  async function loadRoutesLibrary(): Promise<google.maps.RoutesLibrary> {
    await configureLoader()
    routesLibraryPromise ??= importLibrary('routes')
    try {
      return await routesLibraryPromise
    } catch (error) {
      routesLibraryPromise = undefined
      throw error
    }
  }

  return { loadMapsLibrary, loadPlacesLibrary, loadRoutesLibrary }
}
