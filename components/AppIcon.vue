<script setup lang="ts">
defineProps<{
  name: 'location' | 'flag' | 'calendar' | 'search' | 'locate' | 'clock' | 'walk' | 'navigation' | 'leaf' | 'arrow-up' | 'shade' | 'tree' | 'sun' | 'target' | 'warning' | 'close' | 'menu'
  size?: number
}>()
</script>

<template>
  <svg
    class="app-icon"
    :width="size ?? 20"
    :height="size ?? 20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <template v-if="name === 'location'">
      <path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z" />
      <circle cx="12" cy="10" r="2.4" />
    </template>
    <template v-else-if="name === 'flag'">
      <path d="M5 21V4m0 1h10l-2 4 2 4H5" />
    </template>
    <template v-else-if="name === 'calendar'">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M16 3v4M8 3v4M3 10h18" />
    </template>
    <template v-else-if="name === 'search'">
      <circle cx="10.8" cy="10.8" r="6.8" />
      <path d="m16 16 4.5 4.5" />
    </template>
    <template v-else-if="name === 'locate' || name === 'target'">
      <circle cx="12" cy="12" r="3.2" />
      <circle cx="12" cy="12" r="7.5" />
      <path d="M12 1v3M12 20v3M1 12h3M20 12h3" />
    </template>
    <template v-else-if="name === 'clock'">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </template>
    <template v-else-if="name === 'walk'">
      <circle cx="13" cy="4" r="2" />
      <path d="m10 22 2-6-3-3 2-5 4 3 3 1M8 22l-2-5 3-4" />
    </template>
    <template v-else-if="name === 'navigation'">
      <path d="M21 3 10 14" />
      <path d="m21 3-7 18-4-7-7-4 18-7Z" />
    </template>
    <template v-else-if="name === 'leaf'">
      <path d="M20 4C12 4 5 8 5 15c0 3 2 5 5 5 7 0 10-7 10-16Z" />
      <path d="M4 21c3-6 7-9 12-12" />
    </template>
    <template v-else-if="name === 'arrow-up'">
      <path d="M12 21V3M5 10l7-7 7 7" />
    </template>
    <template v-else-if="name === 'shade'">
      <path d="M5 20h14M7 17h10M9 14h6M12 4v7M8.5 7.5 12 4l3.5 3.5" />
    </template>
    <template v-else-if="name === 'tree'">
      <path d="M12 22v-7" />
      <path d="M7 16a4 4 0 0 1 1-7 4.5 4.5 0 0 1 8.6 1.8A3 3 0 0 1 16 17H8.5A3 3 0 0 1 7 16Z" />
    </template>
    <template v-else-if="name === 'sun'">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" />
    </template>
    <template v-else-if="name === 'warning'">
      <path d="M12 3 2.7 20h18.6L12 3Z" />
      <path d="M12 9v5m0 3h.01" />
    </template>
    <template v-else-if="name === 'close'">
      <path d="m6 6 12 12M18 6 6 18" />
    </template>
    <template v-else-if="name === 'menu'">
      <path d="M4 7h16M4 12h16M4 17h16" />
    </template>
  </svg>
</template>
