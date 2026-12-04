export default defineNuxtConfig({
  devtools: { enabled: false },

  modules: ['@sentry/nuxt/module'],

  // Error reporting through the Sentry SDK (Better Stack accepts its protocol).
  // Runtime init is in sentry.{client,server}.config.ts and does nothing without a DSN.
  sentry: {
    // No sourcemap upload, and no build-time rewriting of dependencies (it broke `pg`).
    sourcemaps: { disable: true },
    buildTimeInstrumentation: false,
  },

  runtimeConfig: {
    // A DSN is write-only by design; the browser SDK needs it.
    // Override at runtime with NUXT_PUBLIC_SENTRY_DSN.
    public: {
      sentry: { dsn: process.env.SENTRY_DSN },
    },
  },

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
