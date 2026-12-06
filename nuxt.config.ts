export default defineNuxtConfig({
  compatibilityDate: '2026-08-14',
  devtools: { enabled: false },
  css: ['~/assets/css/main.css'],
  modules: ['@vite-pwa/nuxt'],
  runtimeConfig: {
    public: {
      coolwalkApiBase: process.env.NUXT_PUBLIC_COOLWALK_API_BASE
        ?? (process.env.NODE_ENV === 'production' ? '' : 'http://127.0.0.1:8787'),
    },
  },
  app: {
    head: {
      htmlAttrs: { lang: 'ja' },
      title: 'CoolWalk Tokyo — 涼しい徒歩ルート',
      meta: [
        { name: 'description', content: 'その時間に一番涼しく歩きやすい東京の道を案内します。' },
        { name: 'theme-color', content: '#006b45' },
      ],
      link: [
        { rel: 'icon', href: '/icon-192.png', type: 'image/png', sizes: '192x192' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png', sizes: '180x180' },
      ],
    },
  },
  pwa: {
    registerType: 'autoUpdate',
    manifest: {
      name: 'CoolWalk Tokyo',
      short_name: 'CoolWalk',
      description: '日陰と連続日なたを考慮した徒歩ナビゲーション',
      theme_color: '#006b45',
      background_color: '#f7f8f5',
      display: 'standalone',
      orientation: 'portrait-primary',
      start_url: '/',
      lang: 'ja',
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
      ],
    },
    workbox: { navigateFallback: '/' },
  },
  typescript: {
    typeCheck: true,
    strict: true,
  },
})
