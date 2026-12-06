<script setup lang="ts">
import { distanceMeters } from '~/shared/geo'
import type { Coordinate, NearbyFacilitiesResponse, NearbyFacility, RouteResponse, RouteSearchRequest } from '~/shared/types'
import { clearRouteCache, readRouteCache, writeRouteCache } from '~/utils/route-cache'

interface PlanLocationInput {
  query?: string
  lng?: number
  lat?: number
  label?: string
}

interface PlanRequestBody {
  origin: PlanLocationInput
  destination: PlanLocationInput
  datetime: string
  maxDetourRatio: number
}

const mode = ref<'planner' | 'navigation'>('planner')
const datetime = ref('')
const sliderMinutes = ref(14 * 60 + 30)
const searching = ref(false)
const notice = ref('')
const searchError = ref('')
const response = ref<RouteResponse>()
const facilities = ref<NearbyFacility[]>([])
const facilitiesLoading = ref(false)
const facilitiesWarning = ref('')
const selectedRoute = ref<'shortest' | 'coolwalk'>('coolwalk')
const runtimeConfig = useRuntimeConfig()
const { computeGoogleWalkingRoutes } = useGoogleRoutes()
let requestSequence = 0
let sliderTimer: number | undefined
let facilitiesSequence = 0

function apiUrl(path: string): string {
  const base = String(runtimeConfig.public.coolwalkApiBase ?? '').replace(/\/$/, '')
  return `${base}${path}`
}

function currentLocalDatetime(): string {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function asIsoDatetime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new Error('日時を正しく指定してください。')
  return date.toISOString()
}

function messageFromError(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'data' in error) {
    const data = (error as { data?: { error?: string } }).data
    if (data?.error) return data.error
  }
  return error instanceof Error ? error.message : 'ルート検索に失敗しました。'
}

async function loadNearbyFacilities(routeResponse: RouteResponse): Promise<void> {
  const sequence = ++facilitiesSequence
  const origin = routeResponse.locations?.origin.coordinate ?? routeResponse.coolWalkRoute.geometry[0]
  const destination = routeResponse.locations?.destination.coordinate ?? routeResponse.coolWalkRoute.geometry.at(-1)
  if (!origin || !destination) return
  const center: Coordinate = [(origin[0] + destination[0]) / 2, (origin[1] + destination[1]) / 2]
  const radius = Math.min(5_000, Math.max(900, Math.ceil(distanceMeters(origin, destination) / 2 + 650)))
  facilities.value = []
  facilitiesLoading.value = true
  facilitiesWarning.value = ''
  try {
    const result = await $fetch<NearbyFacilitiesResponse>(apiUrl('/api/facilities'), {
      query: { lat: center[1], lng: center[0], radius },
    })
    if (sequence !== facilitiesSequence) return
    facilities.value = result.facilities
    facilitiesWarning.value = result.warnings.join(' ')
  } catch {
    if (sequence !== facilitiesSequence) return
    facilities.value = []
    facilitiesWarning.value = '周辺施設を取得できませんでした。ルート表示には影響しません。'
  } finally {
    if (sequence === facilitiesSequence) facilitiesLoading.value = false
  }
}

function updateDatetime(value: string): void {
  datetime.value = value
  const time = value.split('T')[1]
  if (time) {
    const [hours = '14', minutes = '30'] = time.split(':')
    sliderMinutes.value = Number(hours) * 60 + Number(minutes)
  }
}

async function executeSearch(request: RouteSearchRequest, successMessage: string): Promise<void> {
  await executePlan({
    origin: request.originCoordinate
      ? { lng: request.originCoordinate[0], lat: request.originCoordinate[1], label: request.origin }
      : { query: request.origin },
    destination: request.destinationCoordinate
      ? { lng: request.destinationCoordinate[0], lat: request.destinationCoordinate[1], label: request.destination }
      : { query: request.destination },
    datetime: asIsoDatetime(request.datetime),
    maxDetourRatio: 1.2,
  }, successMessage)
}

function showNotice(message: string): void {
  notice.value = message
  window.setTimeout(() => {
    if (notice.value === message) notice.value = ''
  }, 2800)
}

async function executePlan(body: PlanRequestBody, successMessage: string): Promise<void> {
  const sequence = ++requestSequence
  searchError.value = ''
  const cached = await readRouteCache(body)
  if (sequence !== requestSequence) return
  if (cached) {
    response.value = cached
    searching.value = false
    showNotice('保存済みの検索結果をすぐに表示しました')
    return
  }

  searching.value = true
  try {
    const googleRoutes = await computeGoogleWalkingRoutes(
      'query' in body.origin
        ? { query: body.origin.query || '' }
        : {
            coordinate: [body.origin.lng ?? 0, body.origin.lat ?? 0],
            label: body.origin.label || '出発地',
          },
      'query' in body.destination
        ? { query: body.destination.query || '' }
        : {
            coordinate: [body.destination.lng ?? 0, body.destination.lat ?? 0],
            label: body.destination.label || '目的地',
          },
    )
    const result = await $fetch<RouteResponse>(apiUrl('/api/plan'), {
      method: 'POST',
      body: {
        origin: {
          lng: googleRoutes.origin.coordinate[0],
          lat: googleRoutes.origin.coordinate[1],
          label: googleRoutes.origin.label,
        },
        destination: {
          lng: googleRoutes.destination.coordinate[0],
          lat: googleRoutes.destination.coordinate[1],
          label: googleRoutes.destination.label,
        },
        datetime: body.datetime,
        maxDetourRatio: body.maxDetourRatio,
        baselineCandidateId: googleRoutes.baselineCandidateId,
        routingCandidates: googleRoutes.candidates,
      },
    })
    await writeRouteCache(body, result)
    if (sequence !== requestSequence) return
    response.value = result
    showNotice(successMessage)
  } catch (error) {
    if (sequence === requestSequence) searchError.value = messageFromError(error)
  } finally {
    if (sequence === requestSequence) searching.value = false
  }
}

function searchRoutes(request: RouteSearchRequest): void {
  updateDatetime(request.datetime)
  void executeSearch(request, '任意地点の歩行ルートと日陰を計算しました')
}

async function clearCachedRoutes(): Promise<void> {
  const deletedEntries = await clearRouteCache()
  showNotice(deletedEntries > 0
    ? `保存済みの検索結果を${deletedEntries}件削除しました`
    : '削除できる検索キャッシュはありません')
}

function updateSlider(value: number): void {
  sliderMinutes.value = value
  const date = datetime.value.split('T')[0] || currentLocalDatetime().split('T')[0] || ''
  const hours = String(Math.floor(value / 60)).padStart(2, '0')
  const minutes = String(value % 60).padStart(2, '0')
  datetime.value = `${date}T${hours}:${minutes}`
  if (sliderTimer) window.clearTimeout(sliderTimer)
  if (response.value?.locations) {
    sliderTimer = window.setTimeout(() => {
      const locations = response.value?.locations
      if (!locations) return
      void executeCoordinateSearch(
        locations.origin.coordinate,
        locations.destination.coordinate,
        datetime.value,
        '指定時刻の日陰とCoolWalkルートを更新しました',
      )
    }, 450)
  }
}

async function executeCoordinateSearch(
  origin: Coordinate,
  destination: Coordinate,
  dateValue: string,
  successMessage: string,
  originLabel = response.value?.locations?.origin.label ?? '現在地',
  destinationLabel = response.value?.locations?.destination.label ?? '目的地',
): Promise<void> {
  await executePlan({
    origin: { lng: origin[0], lat: origin[1], label: originLabel },
    destination: { lng: destination[0], lat: destination[1], label: destinationLabel },
    datetime: asIsoDatetime(dateValue),
    maxDetourRatio: 1.2,
  }, successMessage)
}

function locate(_coordinate: Coordinate): void {
  notice.value = '現在地を出発地として使用します'
  window.setTimeout(() => { notice.value = '' }, 2400)
}

function reroute(now: Date, coordinate: Coordinate): void {
  const destination = response.value?.locations?.destination
  if (!destination) return
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
  datetime.value = local
  void executeCoordinateSearch(coordinate, destination.coordinate, local, '現在地からルートを再計算しました')
}

onMounted(() => {
  const initialDatetime = currentLocalDatetime()
  updateDatetime(initialDatetime)
})

watch(response, (value) => {
  if (value) void loadNearbyFacilities(value)
}, { immediate: true })

onBeforeUnmount(() => {
  if (sliderTimer) window.clearTimeout(sliderTimer)
})
</script>

<template>
  <div v-if="mode === 'planner'" class="app-shell">
    <header class="app-header">
      <a class="brand" href="/" aria-label="CoolWalk Tokyo ホーム">
        <img class="brand-mark" src="/icon-192.png" alt="" width="36" height="36">
        <strong>CoolWalk Tokyo</strong>
      </a>
      <nav aria-label="補助メニュー">
        <button type="button">使い方</button>
        <button type="button"><AppIcon name="menu" :size="19" />メニュー</button>
      </nav>
    </header>

    <main class="planner-layout">
      <PlannerPanel
        :response="response"
        :datetime="datetime"
        :searching="searching"
        :error="searchError"
        :selected-route="selectedRoute"
        @search="searchRoutes"
        @update:datetime="updateDatetime"
        @navigate="mode = 'navigation'"
        @locate="locate"
        @clear-cache="clearCachedRoutes"
        @update:selected-route="selectedRoute = $event"
      />
      <LazyMapView
        v-if="response"
        :response="response"
        :slider-minutes="sliderMinutes"
        :active-route="selectedRoute"
        :facilities="facilities"
        :facilities-loading="facilitiesLoading"
        :facilities-warning="facilitiesWarning"
        @update:slider-minutes="updateSlider"
      />
      <section v-else class="map-empty-state" aria-label="地図を準備中">
        <AppIcon name="location" :size="34" />
        <strong>{{ searching ? 'Googleから歩行ルートを取得中' : '検索すると地図を表示します' }}</strong>
        <span>任意の住所・駅・施設に対応しています。</span>
      </section>
    </main>

    <Transition name="status-fade">
      <p v-if="notice" class="app-notice" role="status">{{ notice }}</p>
    </Transition>
  </div>

  <NavigationView
    v-else-if="response"
    :response="response"
    @exit="mode = 'planner'"
    @reroute="reroute"
  />
</template>
