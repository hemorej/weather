import type { WeatherData, GeoLocation, WeatherCache } from '~/types/weather'

/**
 * Open-Meteo updates its models roughly every 15 minutes; a 10-minute client
 * cache avoids re-fetching on every page load while keeping data current.
 */
const CACHE_TTL = 10 * 60 * 1000
/** Past the TTL but younger than this, an entry is still shown while a refresh runs. */
const CACHE_MAX_STALE = 60 * 60 * 1000
const LOCATION_KEY = 'weather_location'

/** Bump whenever the cached `WeatherData` shape changes so old entries are ignored and swept. */
const CACHE_VERSION = 4
const CACHE_PREFIX = 'weather_cache_'
const CURRENT_PREFIX = `${CACHE_PREFIX}v${CACHE_VERSION}_`

/** Cache key rounded to 2 d.p. so nearby successive lookups share the same entry. */
function cacheKey(lat: number, lon: number): string {
  return `${CURRENT_PREFIX}${lat.toFixed(2)}_${lon.toFixed(2)}`
}

/**
 * One-time cleanup: removes cache entries from older versions, entries too
 * old to show even as stale, and anything unparseable. Entries for cities the user never
 * revisits would otherwise stay in localStorage forever.
 */
function sweepCache(): void {
  if (!import.meta.client) return
  try {
    const stale: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(CACHE_PREFIX)) continue
      if (!key.startsWith(CURRENT_PREFIX)) { stale.push(key); continue }
      try {
        const { timestamp }: WeatherCache = JSON.parse(localStorage.getItem(key)!)
        if (Date.now() - timestamp > CACHE_MAX_STALE) stale.push(key)
      } catch {
        stale.push(key)
      }
    }
    stale.forEach(k => localStorage.removeItem(k))
  } catch {
    // localStorage unavailable — nothing to sweep
  }
}

/**
 * Read/write weather data from localStorage. Entries older than the 10-minute
 * TTL come back flagged `stale`: show them, but refresh. Data whose alerts
 * lookup failed is stored as already stale, so the next load asks again.
 * Both methods are no-ops during SSR (`import.meta.client` guard).
 */
export function useWeatherCache() {
  function get(lat: number, lon: number): { data: WeatherData; stale: boolean } | null {
    if (!import.meta.client) return null
    try {
      const raw = localStorage.getItem(cacheKey(lat, lon))
      if (!raw) return null
      const { timestamp, data }: WeatherCache = JSON.parse(raw)
      const age = Date.now() - timestamp
      if (age > CACHE_MAX_STALE) {
        localStorage.removeItem(cacheKey(lat, lon))
        return null
      }
      return { data, stale: age > CACHE_TTL }
    } catch {
      return null
    }
  }

  function set(lat: number, lon: number, data: WeatherData): void {
    if (!import.meta.client) return
    try {
      const age = data.current.alertsUnavailable ? CACHE_TTL + 1 : 0
      const entry: WeatherCache = { timestamp: Date.now() - age, data }
      localStorage.setItem(cacheKey(lat, lon), JSON.stringify(entry))
    } catch {
      // Silently ignore QuotaExceededError — stale cache is not fatal
    }
  }

  return { get, set, sweep: sweepCache }
}

/**
 * A failed alerts lookup says nothing about alerts, so carry over the unexpired
 * ones already known for this place.
 */
export function keepKnownAlerts(data: WeatherData, previous?: WeatherData): WeatherData {
  if (!data.current.alertsUnavailable || !previous) return data
  const alertDetails = previous.current.alertDetails.filter(a => a.end * 1000 > Date.now())
  if (!alertDetails.length) return data
  const { alertText, alertSeverity } = previous.current
  return { ...data, current: { ...data.current, alertActive: true, alertText, alertSeverity, alertDetails } }
}

/**
 * Persist and restore the user's last selected location across sessions.
 * Falls back to null (the component then uses the default city).
 */
export function useLocationStorage() {
  function load(): GeoLocation | null {
    if (!import.meta.client) return null
    try {
      const raw = localStorage.getItem(LOCATION_KEY)
      return raw ? (JSON.parse(raw) as GeoLocation) : null
    } catch {
      return null
    }
  }

  function save(loc: GeoLocation): void {
    if (!import.meta.client) return
    try {
      localStorage.setItem(LOCATION_KEY, JSON.stringify(loc))
    } catch {
      // Ignore
    }
  }

  return { load, save }
}

/**
 * Calls the Nuxt server route that aggregates Open-Meteo (forecast + air
 * quality) and Environment Canada alerts into the app's WeatherData shape.
 */
export async function fetchWeatherData(loc: GeoLocation): Promise<WeatherData> {
  return $fetch<WeatherData>('/api/weather', {
    params: { lat: loc.lat, lon: loc.lon },
    retry: 0, // the server already retries upstream; retrying here would multiply those calls
  })
}
