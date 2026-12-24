export default defineNuxtConfig({
  devtools: { enabled: false },

  app: {
    head: {
      title: 'Weather',
      meta: [
        { charset: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'theme-color', content: '#ffffff' },
        { name: 'apple-mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-status-bar-style', content: 'default' },
        { name: 'apple-mobile-web-app-title', content: 'Weather' },
      ],
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
        { rel: 'manifest', href: '/site.webmanifest' },
        { rel: 'preload', href: '/fonts/HankenGrotesk-VariableFont_wght.woff2', as: 'font', type: 'font/woff2', crossorigin: '' },
      ],
    },
  },

  css: ['~/assets/css/global.css'],

  nitro: {
    sourceMap: process.env.NODE_ENV !== 'production',
    compressPublicAssets: true,
    // Backs defineCachedFunction (server/api/weather.get.ts). The default
    // in-memory store never evicts, so bound it by entry count and age.
    storage: {
      cache: { driver: 'lruCache', max: 500, ttl: 10 * 60 * 1000 },
    },
    routeRules: {
      '/_nuxt/**': { headers: { 'cache-control': 'public, max-age=31536000, immutable' } },
      '/fonts/**': { headers: { 'cache-control': 'public, max-age=31536000, immutable' } },
    },
  },

  vite: {
    build: {
      cssMinify: true,
    },
  },

  experimental: {
    appManifest: false,
  },

  compatibilityDate: '2026-08-20',
})
