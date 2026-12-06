<script setup lang="ts">
import type { ResolvedLocation } from '~/shared/types'

const props = withDefaults(defineProps<{
  modelValue: string
  inputLabel: string
  autocomplete?: string
}>(), {
  autocomplete: 'off',
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  clear: []
  select: [location: ResolvedLocation]
}>()

interface SuggestionItem {
  prediction: google.maps.places.PlacePrediction
  mainText: string
  secondaryText: string
  kind: string
}

const { loadPlacesLibrary } = useGoogleMaps()
const listboxId = useId()
const root = ref<HTMLDivElement>()
const suggestions = shallowRef<SuggestionItem[]>([])
const loading = ref(false)
const open = ref(false)
const message = ref('')
const errorCode = ref('')
const activeIndex = ref(-1)
let sessionToken: google.maps.places.AutocompleteSessionToken | undefined
let debounceTimer: number | undefined
let requestSequence = 0

function placeKind(types: string[]): string {
  if (types.some(type => ['train_station', 'subway_station', 'transit_station', 'light_rail_station'].includes(type))) return '駅'
  if (types.some(type => ['school', 'university', 'hospital', 'library', 'museum', 'tourist_attraction'].includes(type))) return '施設'
  if (types.some(type => ['lodging', 'shopping_mall', 'department_store', 'store', 'restaurant', 'cafe'].includes(type))) return '店舗・施設'
  if (types.some(type => ['premise', 'subpremise', 'establishment', 'point_of_interest'].includes(type))) return '建物・施設'
  if (types.some(type => ['street_address', 'route', 'intersection'].includes(type))) return '住所'
  return '場所'
}

function resetSuggestions(): void {
  suggestions.value = []
  activeIndex.value = -1
  open.value = false
}

function suggestionFailure(error: unknown): { code: string; message: string } {
  const detail = [
    error instanceof Error ? `${error.name} ${error.message}` : String(error),
    typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '',
    typeof error === 'object' && error !== null && 'status' in error ? String(error.status) : '',
  ].join(' ').toLowerCase()
  if (detail.includes('apinotactivated') || detail.includes('not authorized')
    || detail.includes('request_denied') || detail.includes('permission_denied')) {
    return {
      code: 'places-api-not-enabled',
      message: '候補検索には Google Places API (New) の有効化が必要です。',
    }
  }
  if (detail.includes('invalid_request') || detail.includes('invalid argument')) {
    return { code: 'invalid-request', message: '候補検索の条件を確認してください。' }
  }
  if (detail.includes('undefined') || detail.includes('not a function')) {
    return { code: 'unsupported-library', message: 'Google Maps の候補検索機能を読み込めませんでした。' }
  }
  return { code: 'unknown', message: '候補を取得できません。入力したまま検索できます。' }
}

async function searchSuggestions(value: string, sequence: number): Promise<void> {
  loading.value = true
  message.value = ''
  errorCode.value = ''
  open.value = true
  try {
    const { AutocompleteSessionToken, AutocompleteSuggestion } = await loadPlacesLibrary()
    sessionToken ??= new AutocompleteSessionToken()
    const response = await AutocompleteSuggestion.fetchAutocompleteSuggestions({
      input: value,
      includedRegionCodes: ['jp'],
      language: 'ja',
      region: 'jp',
      locationBias: {
        center: { lat: 35.6812, lng: 139.7671 },
        radius: 50_000,
      },
      sessionToken,
    })
    if (sequence !== requestSequence) return
    suggestions.value = response.suggestions.flatMap((suggestion) => {
      const prediction = suggestion.placePrediction
      if (!prediction) return []
      return [{
        prediction,
        mainText: prediction.mainText?.toString() || prediction.text.toString(),
        secondaryText: prediction.secondaryText?.toString() || '',
        kind: placeKind(prediction.types),
      }]
    }).slice(0, 6)
    activeIndex.value = suggestions.value.length > 0 ? 0 : -1
    message.value = suggestions.value.length === 0 ? '候補が見つかりませんでした。' : ''
  } catch (error) {
    if (sequence !== requestSequence) return
    suggestions.value = []
    activeIndex.value = -1
    const failure = suggestionFailure(error)
    errorCode.value = failure.code
    message.value = failure.message
  } finally {
    if (sequence === requestSequence) loading.value = false
  }
}

function handleInput(event: Event): void {
  const value = (event.target as HTMLInputElement).value
  emit('update:modelValue', value)
  emit('clear')
  message.value = ''
  errorCode.value = ''
  if (debounceTimer) window.clearTimeout(debounceTimer)
  const normalized = value.trim()
  if (normalized.length < 2) {
    requestSequence += 1
    resetSuggestions()
    return
  }
  const sequence = ++requestSequence
  open.value = true
  debounceTimer = window.setTimeout(() => void searchSuggestions(normalized, sequence), 350)
}

async function selectSuggestion(item: SuggestionItem): Promise<void> {
  loading.value = true
  message.value = ''
  try {
    const place = item.prediction.toPlace()
    await place.fetchFields({ fields: ['displayName', 'formattedAddress', 'location', 'types'] })
    if (!place.location) throw new Error('場所の座標を取得できませんでした。')
    const label = place.displayName || item.mainText
    emit('update:modelValue', label)
    emit('select', {
      label,
      coordinate: [place.location.lng(), place.location.lat()],
    })
    sessionToken = undefined
    resetSuggestions()
  } catch {
    message.value = '場所の詳細を取得できません。入力したまま検索できます。'
    open.value = true
  } finally {
    loading.value = false
  }
}

function handleKeydown(event: KeyboardEvent): void {
  if (!open.value || suggestions.value.length === 0) {
    if (event.key === 'Escape') resetSuggestions()
    return
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    activeIndex.value = (activeIndex.value + 1) % suggestions.value.length
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    activeIndex.value = (activeIndex.value - 1 + suggestions.value.length) % suggestions.value.length
  } else if (event.key === 'Enter' && activeIndex.value >= 0) {
    event.preventDefault()
    const item = suggestions.value[activeIndex.value]
    if (item) void selectSuggestion(item)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    resetSuggestions()
  }
}

function handleFocusout(): void {
  window.setTimeout(() => {
    if (!root.value?.contains(document.activeElement)) open.value = false
  })
}

onBeforeUnmount(() => {
  requestSequence += 1
  if (debounceTimer) window.clearTimeout(debounceTimer)
})
</script>

<template>
  <div ref="root" class="location-autocomplete" :data-suggestion-error="errorCode || undefined" @focusout="handleFocusout">
    <input
      :value="modelValue"
      :aria-label="inputLabel"
      :autocomplete="autocomplete"
      role="combobox"
      aria-autocomplete="list"
      :aria-controls="listboxId"
      :aria-expanded="open"
      :aria-busy="loading"
      :aria-activedescendant="activeIndex >= 0 ? `${listboxId}-${activeIndex}` : undefined"
      @input="handleInput"
      @focus="open = suggestions.length > 0 || Boolean(message)"
      @keydown="handleKeydown"
    >
    <slot name="action" />

    <div v-if="open" :id="listboxId" class="location-suggestions" role="listbox" :aria-label="`${inputLabel}の候補`">
      <p v-if="loading" class="location-suggestions__state" role="status">候補を検索中…</p>
      <button
        v-for="(item, index) in suggestions"
        v-else
        :id="`${listboxId}-${index}`"
        :key="item.prediction.placeId"
        type="button"
        role="option"
        :aria-selected="index === activeIndex"
        :class="{ 'location-suggestion--active': index === activeIndex }"
        @mouseenter="activeIndex = index"
        @mousedown.prevent
        @click="selectSuggestion(item)"
      >
        <span>
          <strong>{{ item.mainText }}</strong>
          <small v-if="item.secondaryText">{{ item.secondaryText }}</small>
        </span>
        <em>{{ item.kind }}</em>
      </button>
      <p v-if="!loading && message" class="location-suggestions__state">{{ message }}</p>
    </div>
  </div>
</template>
