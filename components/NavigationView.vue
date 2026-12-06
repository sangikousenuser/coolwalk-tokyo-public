<script setup lang="ts">
import { OffRouteDetector } from '~/shared/coolwalk-engine'
import { distanceMeters, matchPointToRoute } from '~/shared/geo'
import { formatNavigationManeuver } from '~/shared/navigation'
import type { Coordinate, RouteResponse, RouteSegment, SegmentType } from '~/shared/types'

const props = defineProps<{
  response: RouteResponse
}>()

const emit = defineEmits<{
  exit: []
  reroute: [datetime: Date, coordinate: Coordinate]
}>()

const route = computed(() => props.response.coolWalkRoute)
const initialPosition = route.value.geometry[0] ?? [0, 0]
const currentPosition = ref<Coordinate>(initialPosition)
const accuracy = ref<number>()
const gpsState = ref<'locating' | 'active' | 'preview' | 'poor'>('locating')
const rerouteMessage = ref('')
const arrived = ref(false)
const offRouteDetector = new OffRouteDetector()
let watchId: number | undefined
let messageTimer: ReturnType<typeof setTimeout> | undefined
let gpsMatchedToRoute = false

const match = computed(() => matchPointToRoute(currentPosition.value, route.value.geometry))
const physicalRouteDistance = computed(() => route.value.geometry.slice(1).reduce((total, coordinate, index) => {
  const previous = route.value.geometry[index]
  return previous ? total + distanceMeters(previous, coordinate) : total
}, 0))
const progress = computed(() => physicalRouteDistance.value > 0
  ? Math.min(1, match.value.traveledDistance / physicalRouteDistance.value)
  : 0)
const remainingDistance = computed(() => Math.max(0, Math.round(route.value.summary.distanceMeters * (1 - progress.value))))
const remainingMinutes = computed(() => Math.max(1, Math.ceil(route.value.summary.durationMinutes * (1 - progress.value))))
const traveledCoordinates = computed<Coordinate[]>(() => [
  ...route.value.geometry.slice(0, match.value.segmentIndex + 1),
  match.value.coordinate,
])

const nextInstruction = computed(() => route.value.instructions.find(instruction => instruction.distanceFromStart > match.value.traveledDistance + 8))
const nextInstructionDistance = computed(() => Math.max(0, Math.round(
  (nextInstruction.value?.distanceFromStart ?? route.value.summary.distanceMeters) - match.value.traveledDistance,
)))

const maneuverPresentation = computed(() => formatNavigationManeuver(nextInstruction.value))
const maneuverLabel = computed(() => maneuverPresentation.value.label)
const maneuverDetail = computed(() => maneuverPresentation.value.detail)
const maneuverArrowStyle = computed(() => ({
  transform: `rotate(${maneuverPresentation.value.rotationDegrees}deg)`,
}))

const segmentTimeline = computed(() => {
  let distance = 0
  return route.value.segments.map((segment) => {
    const start = distance
    distance += segment.distance
    return { segment, start, end: distance }
  })
})

const upcomingSegments = computed(() => segmentTimeline.value
  .filter(item => item.end > match.value.traveledDistance)
  .slice(0, 4)
  .map(item => item.segment))

const nextShade = computed(() => {
  let ahead = 0
  for (const item of segmentTimeline.value.filter(value => value.end > match.value.traveledDistance)) {
    if (item.segment.type === 'COVERED' || item.segment.type === 'SHADE' || item.segment.type === 'TREE') {
      return { ahead, segment: item.segment }
    }
    ahead += item.segment.distance
  }
  return undefined
})

const nextLongSun = computed(() => {
  let ahead = 0
  for (const item of segmentTimeline.value.filter(value => value.end > match.value.traveledDistance)) {
    if (item.segment.type === 'LONG_SUN') return { ahead, segment: item.segment }
    ahead += item.segment.distance
  }
  return undefined
})

function segmentLabel(type: SegmentType): string {
  if (type === 'COVERED') return '地下・屋内'
  if (type === 'SHADE') return '日陰'
  if (type === 'TREE') return '木陰'
  return type === 'LONG_SUN' ? '長い日なた' : '日なた'
}

function segmentIcon(type: SegmentType): 'shade' | 'tree' | 'sun' {
  if (type === 'COVERED') return 'shade'
  if (type === 'SHADE') return 'shade'
  if (type === 'TREE') return 'tree'
  return 'sun'
}

function segmentClass(segment: RouteSegment): string {
  return segment.type === 'SUN' || segment.type === 'LONG_SUN' ? 'condition-sun' : ''
}

const gpsLabel = computed(() => {
  if (gpsState.value === 'locating') return 'GPSを測位中'
  if (gpsState.value === 'preview') return 'プレビュー位置'
  if (gpsState.value === 'poor') return `低精度 ${Math.round(accuracy.value ?? 0)}m`
  return `精度 ${Math.round(accuracy.value ?? 0)}m`
})

function showMessage(message: string): void {
  rerouteMessage.value = message
  if (messageTimer) clearTimeout(messageTimer)
  messageTimer = setTimeout(() => { rerouteMessage.value = '' }, 3400)
}

function handlePosition(position: GeolocationPosition): void {
  const nextAccuracy = position.coords.accuracy
  accuracy.value = nextAccuracy
  if (nextAccuracy > 50) {
    gpsState.value = 'poor'
    return
  }

  gpsState.value = 'active'
  const coordinate: Coordinate = [position.coords.longitude, position.coords.latitude]
  const routeMatch = matchPointToRoute(coordinate, route.value.geometry)

  if (!gpsMatchedToRoute && routeMatch.distanceToRoute > 120) {
    gpsState.value = 'preview'
    return
  }
  gpsMatchedToRoute = true
  currentPosition.value = routeMatch.distanceToRoute <= 35 ? routeMatch.coordinate : coordinate

  if (offRouteDetector.update(routeMatch.distanceToRoute, nextAccuracy)) {
    offRouteDetector.reset()
    showMessage('ルートを再計算しました')
    emit('reroute', new Date(), coordinate)
  }

  const destination = route.value.geometry.at(-1)
  if (destination && distanceMeters(coordinate, destination) <= 20) arrived.value = true
}

onMounted(() => {
  if (!navigator.geolocation) {
    gpsState.value = 'preview'
    return
  }
  watchId = navigator.geolocation.watchPosition(
    handlePosition,
    () => { gpsState.value = 'preview' },
    { enableHighAccuracy: true, maximumAge: 3_000, timeout: 10_000 },
  )
})

onBeforeUnmount(() => {
  if (watchId !== undefined) navigator.geolocation.clearWatch(watchId)
  if (messageTimer) clearTimeout(messageTimer)
})
</script>

<template>
  <main class="navigation-view">
    <header class="navigation-header">
      <strong>ナビゲーション</strong>
      <button type="button" @click="emit('exit')">終了</button>
    </header>

    <LazyMapView
      class="navigation-map"
      :response="response"
      :navigation="true"
      :current-position="currentPosition"
      :traveled-coordinates="traveledCoordinates"
    />

    <section class="maneuver-panel" :aria-label="`次の案内: ${nextInstructionDistance}m先を${maneuverLabel}`">
      <div class="maneuver-primary">
        <AppIcon class="maneuver-arrow" name="arrow-up" :size="52" :style="maneuverArrowStyle" />
        <p>
          <strong>{{ nextInstructionDistance }}<span>m</span></strong>
          <b>{{ maneuverLabel }}</b>
          <small>{{ maneuverDetail }}</small>
        </p>
      </div>
      <div class="maneuver-conditions">
        <p v-if="nextShade"><AppIcon name="shade" :size="20" /><span>約{{ Math.round(nextShade.ahead) }}m先 <strong>{{ segmentLabel(nextShade.segment.type) }}</strong></span></p>
        <p v-else><AppIcon name="shade" :size="20" /><span>この先の日陰情報はありません</span></p>
        <p v-if="nextLongSun"><AppIcon name="sun" :size="20" /><span>約{{ Math.round(nextLongSun.ahead) }}m先、約{{ Math.round(nextLongSun.segment.distance) }}m<br><strong>日なた</strong>が続きます</span></p>
        <p v-else><AppIcon name="sun" :size="20" /><span>長い日なた区間はありません</span></p>
      </div>
    </section>

    <Transition name="status-fade">
      <p v-if="rerouteMessage" class="reroute-toast" role="status">
        <span>✓</span>{{ rerouteMessage }}
      </p>
    </Transition>

    <p class="gps-quality"><AppIcon name="target" :size="16" />{{ gpsLabel }}</p>

    <section class="navigation-sheet" aria-label="ナビゲーション状況">
      <div class="sheet-handle" aria-hidden="true" />
      <h2>次の案内</h2>
      <div class="condition-sequence">
        <template v-for="(segment, index) in upcomingSegments" :key="segment.id">
          <i v-if="index > 0">›</i>
          <span :class="segmentClass(segment)">
            <AppIcon :name="segmentIcon(segment.type)" :size="21" />
            <b>約{{ Math.max(1, Math.round(segment.distance)) }}m</b>
            <small>{{ segmentLabel(segment.type) }}</small>
          </span>
        </template>
      </div>

      <div class="remaining-metrics">
        <p><AppIcon name="flag" :size="21" /><span>残り <strong>{{ remainingDistance }}m</strong></span></p>
        <p><AppIcon name="clock" :size="21" /><span>約<strong>{{ remainingMinutes }}分</strong></span></p>
        <p><span class="shade-meter" aria-hidden="true" /><span>推定日陰率 <strong>{{ Math.round(route.summary.shadeRatio * 100) }}%</strong></span></p>
      </div>

      <p class="destination-row"><AppIcon name="location" :size="21" />{{ response.locations?.destination.label ?? '目的地' }}</p>
    </section>

    <section v-if="arrived" class="arrival-dialog" role="dialog" aria-modal="true" aria-labelledby="arrival-title">
      <AppIcon name="flag" :size="30" />
      <h2 id="arrival-title">目的地に到着しました</h2>
      <p>CoolWalkナビゲーションを終了します。</p>
      <button class="primary-button" type="button" @click="emit('exit')">検索画面へ戻る</button>
    </section>
  </main>
</template>
