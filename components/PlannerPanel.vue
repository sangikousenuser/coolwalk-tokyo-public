<script setup lang="ts">
import type { Coordinate, RouteResponse, RouteSearchRequest } from '~/shared/types'

const props = defineProps<{
  response?: RouteResponse
  datetime: string
  searching: boolean
  error?: string
  selectedRoute: 'shortest' | 'coolwalk'
}>()

const emit = defineEmits<{
  search: [request: RouteSearchRequest]
  'update:datetime': [value: string]
  navigate: []
  locate: [coordinate: Coordinate]
  'clear-cache': []
  'update:selected-route': [value: 'shortest' | 'coolwalk']
}>()

const origin = ref('新宿駅 西口')
const destination = ref('東京都庁 第一本庁舎')
const locating = ref(false)
const originCoordinate = ref<Coordinate>()
const destinationCoordinate = ref<Coordinate>()
const comparisonMode = computed<'sun-streak' | 'shade' | 'none'>(() => {
  if (!props.response) return 'none'
  if (props.response.comparison.maxSunStreakAfter < props.response.comparison.maxSunStreakBefore) return 'sun-streak'
  if (props.response.coolWalkRoute.summary.shadeRatio > props.response.shortestRoute.summary.shadeRatio) return 'shade'
  return 'none'
})

const dataNote = computed(() => {
  if (!props.response) return 'Googleで歩行ルートを検索し、OSMの環境データで日陰を評価します'
  if (props.response.environmentMode === 'osm-buildings-trees-and-shelter') {
    return props.response.shadows.features.length > 0
      ? 'Google歩行ルート · OSM建物・樹木・地下／屋内経路から日陰推定'
      : 'Google歩行ルート · OSM樹木・地下／屋内経路から評価（建物影データなし）'
  }
  if (props.response.environmentMode === 'osm-buildings-and-trees') return 'Google歩行ルート · OSM建物・樹木から日陰推定'
  if (props.response.environmentMode === 'night') return 'Google歩行ルート · 夜間評価'
  return 'Google歩行ルート · 日射のみの推定'
})

function submit(): void {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  emit('search', {
    origin: origin.value,
    destination: destination.value,
    datetime: props.datetime,
    ...(originCoordinate.value ? { originCoordinate: originCoordinate.value } : {}),
    ...(destinationCoordinate.value ? { destinationCoordinate: destinationCoordinate.value } : {}),
  })
}

function editOrigin(): void {
  originCoordinate.value = undefined
}

function editDestination(): void {
  destinationCoordinate.value = undefined
}

function selectOrigin(location: { coordinate: Coordinate }): void {
  originCoordinate.value = location.coordinate
}

function selectDestination(location: { coordinate: Coordinate }): void {
  destinationCoordinate.value = location.coordinate
}

function useCurrentLocation(): void {
  if (!navigator.geolocation) return
  locating.value = true
  navigator.geolocation.getCurrentPosition(
    (position) => {
      origin.value = `現在地 (${position.coords.latitude.toFixed(5)}, ${position.coords.longitude.toFixed(5)})`
      originCoordinate.value = [position.coords.longitude, position.coords.latitude]
      locating.value = false
      emit('locate', originCoordinate.value)
    },
    () => {
      locating.value = false
    },
    { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
  )
}
</script>

<template>
  <aside class="planner-panel" aria-label="ルート検索">
    <form class="search-form" @submit.prevent="submit">
      <label class="form-row">
        <span class="form-label"><AppIcon name="location" :size="19" />出発地</span>
        <LocationAutocomplete
          v-model="origin"
          class="field-with-action"
          input-label="出発地"
          autocomplete="off"
          @clear="editOrigin"
          @select="selectOrigin"
        >
          <template #action>
            <button type="button" class="field-action" :aria-label="locating ? '現在地を取得中' : '現在地を出発地にする'" @click="useCurrentLocation">
              <AppIcon name="locate" :size="17" />
            </button>
          </template>
        </LocationAutocomplete>
      </label>

      <label class="form-row">
        <span class="form-label"><AppIcon name="flag" :size="19" />目的地</span>
        <LocationAutocomplete
          v-model="destination"
          input-label="目的地"
          autocomplete="off"
          @clear="editDestination"
          @select="selectDestination"
        />
      </label>

      <label class="form-row">
        <span class="form-label"><AppIcon name="calendar" :size="19" />日時</span>
        <input
          :value="datetime"
          type="datetime-local"
          aria-label="日時"
          @input="emit('update:datetime', ($event.target as HTMLInputElement).value)"
        >
      </label>

      <button class="primary-button search-button" type="submit" :disabled="searching">
        <span v-if="searching" class="loading-dot" aria-hidden="true" />
        <AppIcon v-else name="search" :size="19" />
        {{ searching ? '日陰を計算中…' : '涼しいルートを検索' }}
      </button>
      <p v-if="error" class="search-error" role="alert">{{ error }}</p>
    </form>

    <div v-if="response" class="route-options" aria-label="ルート比較">
      <RouteCard
        :route="response.shortestRoute"
        :selected="selectedRoute === 'shortest'"
        @select="emit('update:selected-route', 'shortest')"
      />
      <RouteCard
        :route="response.coolWalkRoute"
        :selected="selectedRoute === 'coolwalk'"
        @select="emit('update:selected-route', 'coolwalk')"
      />
    </div>

    <div v-else class="route-empty" aria-live="polite">
      <AppIcon name="location" :size="26" />
      <strong>{{ searching ? '歩行ルートと日陰を計算中…' : '任意の出発地と目的地を検索' }}</strong>
      <span>住所、駅名、施設名、または現在地を利用できます。</span>
    </div>

    <p v-if="response" class="comparison-copy">
      <AppIcon name="leaf" :size="20" />
      <span v-if="comparisonMode === 'sun-streak'">
        <strong>+{{ response.comparison.timeDifferenceMinutes }}分</strong>で、最大連続日なたを
        <strong class="metric-warning">{{ response.comparison.maxSunStreakBefore }}m</strong>
        →
        <strong>{{ response.comparison.maxSunStreakAfter }}m</strong>に減らせます
      </span>
      <span v-else-if="comparisonMode === 'shade'">
        <strong>+{{ response.comparison.timeDifferenceMinutes }}分</strong>で、推定日陰率を
        <strong>{{ Math.round(response.shortestRoute.summary.shadeRatio * 100) }}%</strong>
        →
        <strong>{{ Math.round(response.coolWalkRoute.summary.shadeRatio * 100) }}%</strong>に高められます
      </span>
      <span v-else>
        最短距離+20%以内で日陰を評価した結果、<strong>このルートが最適です</strong>
      </span>
    </p>

    <button class="primary-button navigation-button" type="button" :disabled="!response || searching" @click="emit('navigate')">
      <AppIcon name="navigation" :size="21" />
      ナビを開始
    </button>

    <div class="cache-controls">
      <p class="data-note">{{ dataNote }}</p>
      <button class="cache-clear-button" type="button" :disabled="searching" @click="emit('clear-cache')">
        セッションキャッシュを削除
      </button>
    </div>
    <p v-if="response?.routingWarnings?.length" class="routing-warning" role="note">
      Googleルートの注意: {{ response.routingWarnings.join('、') }}
    </p>
    <p class="estimate-note">日陰と涼しさは推定値です。熱中症対策として休憩・水分補給も行ってください。</p>
    <nav class="legal-links" aria-label="データとポリシー">
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>
      <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener noreferrer">地図の誤りを修正</a>
      <a href="/terms.html">利用規約</a>
      <a href="/privacy.html">プライバシー</a>
    </nav>
  </aside>
</template>
