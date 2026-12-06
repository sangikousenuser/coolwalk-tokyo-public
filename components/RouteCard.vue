<script setup lang="ts">
import type { RoutePlan } from '~/shared/types'

const props = defineProps<{
  route: RoutePlan
  selected: boolean
}>()

const emit = defineEmits<{
  select: []
}>()

const formatDistance = (meters: number) => meters >= 1000
  ? `${(meters / 1000).toFixed(2)}km`
  : `${meters}m`
</script>

<template>
  <button
    class="route-card"
    :class="{ 'route-card--selected': selected }"
    type="button"
    :aria-pressed="selected"
    @click="emit('select')"
  >
    <span class="route-card__heading">
      <strong>{{ route.name }}</strong>
      <span class="route-radio" aria-hidden="true"><span /></span>
    </span>

    <span class="route-card__primary">
      <span><AppIcon name="clock" :size="18" /> {{ route.summary.durationMinutes }}分</span>
      <span><AppIcon name="walk" :size="18" /> {{ formatDistance(route.summary.distanceMeters) }}</span>
    </span>

    <span class="route-card__metrics">
      <span>
        <small>推定日陰率</small>
        <strong>{{ Math.round(route.summary.shadeRatio * 100) }}%</strong>
      </span>
      <span>
        <small>最大連続日なた</small>
        <strong :class="{ 'metric-warning': route.summary.maxSunStreak >= 50 }">{{ route.summary.maxSunStreak }}m</strong>
      </span>
      <span>
        <small>Cool Score</small>
        <strong>{{ route.summary.coolScore }}</strong>
      </span>
    </span>
  </button>
</template>
