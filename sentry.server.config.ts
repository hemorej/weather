import * as Sentry from '@sentry/nuxt'

// Bundled into the Nitro server build by @sentry/nuxt. No DSN means the SDK never initialises.
if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV,
    tracesSampleRate: 0,
    // Sentry collects cookies, headers, bodies and user info by default; keep it all off.
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
  })
}
