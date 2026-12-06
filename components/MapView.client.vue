<script setup lang="ts">
import type { Coordinate, NearbyFacility, NearbyFacilityKind, RouteResponse, SegmentType } from '~/shared/types'

const props = withDefaults(defineProps<{
  response: RouteResponse
  sliderMinutes?: number
  navigation?: boolean
  currentPosition?: Coordinate
  traveledCoordinates?: Coordinate[]
  activeRoute?: 'shortest' | 'coolwalk'
  facilities?: NearbyFacility[]
  facilitiesLoading?: boolean
  facilitiesWarning?: string
}>(), {
  sliderMinutes: 870,
  navigation: false,
  currentPosition: undefined,
  traveledCoordinates: () => [],
  activeRoute: 'coolwalk',
  facilities: () => [],
  facilitiesLoading: false,
  facilitiesWarning: '',
})

const emit = defineEmits<{
  'update:sliderMinutes': [value: number]
}>()

type GoogleMapOverlay = google.maps.Polyline | google.maps.Polygon | google.maps.Circle | google.maps.OverlayView

const segmentColors: Record<SegmentType, string> = {
  COVERED: '#7656b3',
  SHADE: '#258fbd',
  TREE: '#239b63',
  SUN: '#ef9b23',
  LONG_SUN: '#e65d2f',
}

const { loadMapsLibrary } = useGoogleMaps()
const mapContainer = ref<HTMLDivElement>()
const mapFailed = ref(false)
const mapReady = ref(false)
const mapFailureDetail = ref('')
let map: google.maps.Map | undefined
let overlays: GoogleMapOverlay[] = []
let facilityOverlays: google.maps.OverlayView[] = []
let facilityInfoWindow: google.maps.InfoWindow | undefined
let currentMarker: google.maps.Circle | undefined
let traveledLine: google.maps.Polyline | undefined
let mapLoadTimer: number | undefined

const facilityVisibility = reactive<Record<NearbyFacilityKind, boolean>>({
  drinking_water: true,
  park: true,
  cool_spot: true,
  mist: true,
})

const facilityCategories: Array<{
  kind: NearbyFacilityKind
  label: string
  shortLabel: string
  color: string
}> = [
  { kind: 'drinking_water', label: '給水スポット', shortLabel: '水', color: '#1677a6' },
  { kind: 'park', label: '公園', shortLabel: '公', color: '#2d7d52' },
  { kind: 'cool_spot', label: 'クールスポット', shortLabel: '涼', color: '#7656b3' },
  { kind: 'mist', label: 'ミスト・噴水', shortLabel: '霧', color: '#08778a' },
]

const facilityCounts = computed(() => Object.fromEntries(facilityCategories.map(category => [
  category.kind,
  props.facilities.filter(facility => facility.kind === category.kind).length,
])) as Record<NearbyFacilityKind, number>)

const timeLabel = computed(() => {
  const hours = Math.floor(props.sliderMinutes / 60)
  const minutes = props.sliderMinutes % 60
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
})

const sliderStyle = computed(() => ({
  '--slider-position': `${((props.sliderMinutes - 600) / 480) * 100}%`,
}))

const displayedRoute = computed(() => props.activeRoute === 'shortest'
  ? props.response.shortestRoute
  : props.response.coolWalkRoute)
const longSunWarning = computed(() => [...displayedRoute.value.segments]
  .filter(segment => segment.type === 'LONG_SUN')
  .sort((a, b) => b.distance - a.distance)[0])
const shadowCount = computed(() => props.response.shadows.features.length)

function latLng(coordinate: Coordinate): google.maps.LatLngLiteral {
  return { lng: coordinate[0], lat: coordinate[1] }
}

function addOverlay<T extends GoogleMapOverlay>(overlay: T): T {
  overlays.push(overlay)
  return overlay
}

function clearOverlays(): void {
  for (const overlay of overlays) overlay.setMap(null)
  overlays = []
  currentMarker = undefined
  traveledLine = undefined
}

function clearFacilityOverlays(): void {
  for (const overlay of facilityOverlays) overlay.setMap(null)
  facilityOverlays = []
  facilityInfoWindow?.close()
  facilityInfoWindow = undefined
}

function facilityMarker(facility: NearbyFacility): google.maps.OverlayView {
  const coordinate = latLng(facility.coordinate)
  const category = facilityCategories.find(value => value.kind === facility.kind) ?? facilityCategories[0]!
  const overlay = new class extends google.maps.OverlayView {
    private element?: HTMLButtonElement

    override onAdd(): void {
      const element = document.createElement('button')
      element.type = 'button'
      element.textContent = category.shortLabel
      element.title = `${category.label}: ${facility.name}`
      element.setAttribute('aria-label', `${category.label}: ${facility.name}`)
      element.className = 'facility-map-marker'
      element.style.setProperty('--facility-color', category.color)
      element.addEventListener('click', () => {
        if (!map) return
        facilityInfoWindow?.close()
        const content = document.createElement('div')
        content.className = 'facility-info-window'
        const title = document.createElement('strong')
        title.textContent = facility.name
        const label = document.createElement('span')
        label.textContent = category.label
        const detail = document.createElement('small')
        detail.textContent = facility.detail || `出典: ${facility.source}`
        content.appendChild(title)
        content.appendChild(label)
        content.appendChild(detail)
        facilityInfoWindow = new google.maps.InfoWindow({ content, position: coordinate })
        facilityInfoWindow.open({ map })
      })
      this.element = element
      this.getPanes()?.overlayMouseTarget.appendChild(element)
    }

    override draw(): void {
      const pixel = this.getProjection().fromLatLngToDivPixel(coordinate)
      if (!pixel || !this.element) return
      this.element.style.left = `${pixel.x}px`
      this.element.style.top = `${pixel.y}px`
    }

    override onRemove(): void {
      this.element?.remove()
      this.element = undefined
    }
  }()
  overlay.setMap(map ?? null)
  return overlay
}

function renderFacilityOverlays(): void {
  clearFacilityOverlays()
  if (!map || props.navigation) return
  facilityOverlays = props.facilities
    .filter(facility => facilityVisibility[facility.kind])
    .map(facilityMarker)
}

function routeBounds(): google.maps.LatLngBounds | undefined {
  const coordinates = displayedRoute.value.geometry
  if (coordinates.length === 0) return undefined
  const bounds = new google.maps.LatLngBounds()
  for (const coordinate of coordinates) bounds.extend(latLng(coordinate))
  return bounds
}

function endpointMarker(position: Coordinate, label: 'S' | 'G', color: string): google.maps.OverlayView {
  const coordinate = latLng(position)
  const overlay = new class extends google.maps.OverlayView {
    private element?: HTMLDivElement

    override onAdd(): void {
      const element = document.createElement('div')
      element.textContent = label
      element.setAttribute('role', 'img')
      element.setAttribute('aria-label', label === 'S' ? '出発地' : '目的地')
      Object.assign(element.style, {
        position: 'absolute',
        display: 'grid',
        placeItems: 'center',
        width: '30px',
        height: '30px',
        color: '#ffffff',
        background: color,
        border: '3px solid #ffffff',
        borderRadius: '50%',
        boxShadow: '0 2px 5px rgba(23, 35, 43, 0.24)',
        boxSizing: 'border-box',
        fontSize: '11px',
        fontWeight: '800',
        lineHeight: '1',
        pointerEvents: 'none',
        transform: 'translate(-50%, -50%)',
        zIndex: '40',
      })
      this.element = element
      this.getPanes()?.overlayMouseTarget.appendChild(element)
    }

    override draw(): void {
      const pixel = this.getProjection().fromLatLngToDivPixel(coordinate)
      if (!pixel || !this.element) return
      this.element.style.left = `${pixel.x}px`
      this.element.style.top = `${pixel.y}px`
    }

    override onRemove(): void {
      this.element?.remove()
      this.element = undefined
    }
  }()
  overlay.setMap(map ?? null)
  return overlay
}

function renderMapContent(): void {
  if (!map) return
  clearOverlays()

  for (const feature of props.response.shadows.features) {
    addOverlay(new google.maps.Polygon({
      map,
      paths: (feature.geometry.coordinates[0] as Coordinate[]).map(latLng),
      fillColor: '#08778a',
      fillOpacity: props.navigation ? 0.28 : 0.42,
      strokeColor: '#034c5b',
      strokeOpacity: 0.92,
      strokeWeight: 1.5,
      clickable: false,
      zIndex: 3,
    }))
  }

  for (const feature of props.response.trees.features) {
    addOverlay(new google.maps.Circle({
      map,
      center: latLng(feature.geometry.coordinates as Coordinate),
      radius: props.navigation ? 4.5 : 3.5,
      fillColor: '#239b63',
      fillOpacity: 0.9,
      strokeColor: '#ffffff',
      strokeOpacity: 1,
      strokeWeight: 1,
      clickable: false,
      zIndex: 4,
    }))
  }

  addOverlay(new google.maps.Polyline({
    map,
    path: displayedRoute.value.geometry.map(latLng),
    strokeColor: '#ffffff',
    strokeOpacity: 0.94,
    strokeWeight: props.navigation ? 13 : 11,
    clickable: false,
    zIndex: 10,
  }))

  if (props.activeRoute === 'shortest') {
    addOverlay(new google.maps.Polyline({
      map,
      path: props.response.shortestRoute.geometry.map(latLng),
      strokeColor: '#59666d',
      strokeOpacity: 1,
      strokeWeight: props.navigation ? 9 : 7,
      clickable: false,
      zIndex: 12,
    }))
  } else {
    for (const segment of props.response.coolWalkRoute.segments) {
      addOverlay(new google.maps.Polyline({
        map,
        path: segment.coordinates.map(latLng),
        strokeColor: segmentColors[segment.type],
        strokeOpacity: 1,
        strokeWeight: props.navigation ? 9 : 7,
        clickable: false,
        zIndex: 12,
      }))
    }
  }

  traveledLine = addOverlay(new google.maps.Polyline({
    map,
    path: props.traveledCoordinates.map(latLng),
    strokeColor: '#7e8888',
    strokeOpacity: 0.72,
    strokeWeight: 9,
    clickable: false,
    zIndex: 20,
  }))

  if (props.currentPosition) {
    currentMarker = addOverlay(new google.maps.Circle({
      map,
      center: latLng(props.currentPosition),
      radius: 9,
      fillColor: '#006b45',
      fillOpacity: 1,
      strokeColor: '#ffffff',
      strokeOpacity: 1,
      strokeWeight: 4,
      clickable: false,
      zIndex: 50,
    }))
    map.setCenter(latLng(props.currentPosition))
    map.setZoom(17)
  } else {
    const origin = displayedRoute.value.geometry[0]
    const destination = displayedRoute.value.geometry.at(-1)
    if (origin) addOverlay(endpointMarker(origin, 'S', '#17232b'))
    if (destination) addOverlay(endpointMarker(destination, 'G', '#006b45'))
    const bounds = routeBounds()
    if (bounds) map.fitBounds(bounds, 72)
  }
}

function updateDynamicMapData(): void {
  traveledLine?.setPath(props.traveledCoordinates.map(latLng))
  if (props.currentPosition) {
    currentMarker?.setCenter(latLng(props.currentPosition))
    if (props.navigation) map?.panTo(latLng(props.currentPosition))
  }
}

async function initializeMap(): Promise<void> {
  if (!mapContainer.value) return
  if (mapLoadTimer) window.clearTimeout(mapLoadTimer)
  clearOverlays()
  if (map) google.maps.event.clearInstanceListeners(map)
  mapContainer.value.replaceChildren()
  map = undefined
  mapReady.value = false
  mapFailed.value = false
  mapFailureDetail.value = ''
  mapLoadTimer = window.setTimeout(() => {
    if (!mapReady.value) {
      mapFailed.value = true
      mapFailureDetail.value = 'Google Mapsの読み込みがタイムアウトしました。'
    }
  }, 15_000)

  try {
    const { config, library } = await loadMapsLibrary()
    const { Map } = library
    map = new Map(mapContainer.value, {
      center: latLng(props.currentPosition ?? props.response.coolWalkRoute.geometry[0] ?? [139.7671, 35.6812]),
      zoom: props.navigation ? 17 : 15,
      mapTypeId: google.maps.MapTypeId.ROADMAP,
      mapId: config.mapId,
      clickableIcons: false,
      streetViewControl: false,
      mapTypeControl: false,
      fullscreenControl: false,
      gestureHandling: 'greedy',
      zoomControl: true,
      zoomControlOptions: { position: google.maps.ControlPosition.RIGHT_CENTER },
      backgroundColor: '#e8ede9',
    })
    renderMapContent()
    renderFacilityOverlays()
    google.maps.event.addListenerOnce(map, 'idle', () => {
      mapReady.value = true
      mapFailed.value = false
      if (mapLoadTimer) window.clearTimeout(mapLoadTimer)
    })
  } catch (error) {
    if (mapLoadTimer) window.clearTimeout(mapLoadTimer)
    mapFailed.value = true
    mapFailureDetail.value = error instanceof Error ? error.message : 'Google Mapsを初期化できませんでした。'
  }
}

onMounted(initializeMap)

watch(() => props.response, () => renderMapContent(), { deep: true })
watch(() => props.activeRoute, () => renderMapContent())
watch(() => props.facilities, renderFacilityOverlays, { deep: true })
watch(facilityVisibility, renderFacilityOverlays, { deep: true })
watch(() => props.traveledCoordinates, updateDynamicMapData, { deep: true })
watch(() => props.currentPosition, updateDynamicMapData)

onBeforeUnmount(() => {
  if (mapLoadTimer) window.clearTimeout(mapLoadTimer)
  clearOverlays()
  clearFacilityOverlays()
  if (map) google.maps.event.clearInstanceListeners(map)
  mapContainer.value?.replaceChildren()
  map = undefined
})
</script>

<template>
  <section
    class="map-surface"
    :class="{ 'map-surface--navigation': navigation }"
    :data-map-status="mapReady ? 'ready' : mapFailed ? 'error' : 'loading'"
    data-map-provider="google"
    :data-map-error="mapFailureDetail || undefined"
    :data-shadow-count="shadowCount"
    :data-shadows-visible="mapReady && shadowCount > 0"
    :data-active-route="activeRoute"
    :data-active-route-id="displayedRoute.id"
    aria-label="CoolWalkルート地図（Google Maps）"
  >
    <div ref="mapContainer" class="map-canvas" :class="{ 'map-canvas--ready': mapReady }" />

    <div v-if="!mapReady" class="map-load-state" role="status">
      <span v-if="!mapFailed" class="map-loading-spinner" aria-hidden="true" />
      <AppIcon v-else name="warning" :size="24" />
      <strong>{{ mapFailed ? 'Google Mapsを読み込めませんでした' : 'Google Mapsを読み込み中' }}</strong>
      <span v-if="mapFailed">{{ mapFailureDetail || '通信状態を確認して再試行してください。' }}</span>
      <button v-if="mapFailed" type="button" @click="initializeMap">再試行</button>
    </div>

    <div v-if="!navigation" class="map-legend" aria-label="地図の凡例">
      <span><i class="legend-line legend-line--covered" />地下・屋内</span>
      <span><i class="legend-line legend-line--shade" />日陰</span>
      <span><i class="legend-line legend-line--tree" />街路樹</span>
      <span><i class="legend-line legend-line--sun" />日なた</span>
      <span><i class="legend-line legend-line--long-sun" />長い日なた</span>
      <span><i class="legend-line legend-line--shortest" />{{ activeRoute === 'shortest' ? 'Google最短ルート（表示中）' : 'Google最短ルート' }}</span>
      <span><i class="legend-block" />建物の影（青緑・予測）</span>
    </div>

    <fieldset v-if="!navigation" class="facility-layer-control" aria-label="周辺施設の表示切り替え">
      <legend>周辺の涼みスポット</legend>
      <label v-for="category in facilityCategories" :key="category.kind">
        <input v-model="facilityVisibility[category.kind]" type="checkbox">
        <i :style="{ '--facility-color': category.color }" aria-hidden="true">{{ category.shortLabel }}</i>
        <span>{{ category.label }} <small>{{ facilityCounts[category.kind] }}</small></span>
      </label>
      <p v-if="facilitiesLoading" role="status">周辺施設を取得中…</p>
      <p v-else-if="facilitiesWarning" class="facility-layer-warning">{{ facilitiesWarning }}</p>
      <small class="facility-layer-note">表示のみ（Cool Score・ルート選定には不使用）</small>
    </fieldset>

    <div
      v-if="!navigation && mapReady"
      class="shadow-status"
      :class="{ 'shadow-status--empty': shadowCount === 0 }"
      role="status"
      aria-live="polite"
    >
      <i class="shadow-status__swatch" aria-hidden="true" />
      <span>
        <strong>建物影 {{ shadowCount }}件</strong>
        <small>{{ shadowCount > 0 ? '青緑の面で表示中' : '建物データを取得できませんでした' }}</small>
      </span>
    </div>

    <div v-if="!navigation && longSunWarning" class="sun-warning-callout">
      <AppIcon name="warning" :size="20" />
      <span><strong>約{{ Math.round(longSunWarning.distance) }}m</strong> 日なたが続きます</span>
    </div>

    <div v-if="!navigation" class="time-control">
      <span>10:00</span>
      <label :style="sliderStyle">
        <span class="time-bubble">{{ timeLabel }}</span>
        <input
          :value="sliderMinutes"
          type="range"
          min="600"
          max="1080"
          step="30"
          aria-label="日陰を計算する時刻"
          @input="emit('update:sliderMinutes', Number(($event.target as HTMLInputElement).value))"
        >
      </label>
      <span>18:00</span>
    </div>
  </section>
</template>
