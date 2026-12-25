<script setup lang="ts">
import type { AlertSeverity, GeoLocation, WeatherData, WeatherDaily, WeatherHourly } from '~/types/weather'
import { useWeatherCache, useLocationStorage, fetchWeatherData, keepKnownAlerts } from '~/composables/useWeather'
import { useGeocoding } from '~/composables/useGeocoding'
import { useTemperatureColor } from '~/composables/useTemperatureColor'
import { useDarkMode } from '~/composables/useDarkMode'

// ── Default location ──────────────────────────────────────────────────────────
const DEFAULT_LOCATION: GeoLocation = {
  name: 'Montreal', country: 'CA', state: 'Quebec', lat: 45.5088, lon: -73.5878,
}

// ── State ─────────────────────────────────────────────────────────────────────
const cache          = useWeatherCache()
const storage        = useLocationStorage()
// Read during setup (client-only, see app.vue) so cached weather is in the first paint.
const location       = ref<GeoLocation>(storage.load() ?? DEFAULT_LOCATION)
const weatherData    = ref<WeatherData | null>(null)
const loading        = ref(false)
const error          = ref<string | null>(null)
const showLoading    = ref(false)
let shownAt = 0

watch(loading, (isLoading) => {
  if (isLoading) {
    showLoading.value = true
    shownAt = Date.now()
  } else {
    const remain = Math.max(0, 200 - (Date.now() - shownAt))
    setTimeout(() => { showLoading.value = false }, remain)
  }
}, { flush: 'sync' }) // sync: the overlay must be in the first render on a cache miss
const bgColor        = ref('#ffffff')
const selectedDayIdx = ref<number | null>(null)

const editingCity   = ref(false)
const searchQuery   = ref('')
const searchResults = ref<GeoLocation[]>([])
const showAlert     = ref(false)
const selectedMetric = ref<'rain' | 'wind' | 'humidity' | 'aqi'>('rain')
const feelsLikeMode  = ref(false)

// ── Template refs ─────────────────────────────────────────────────────────────
const cityInputEl = ref<HTMLInputElement | null>(null)
const hourlyEl    = ref<HTMLElement | null>(null)

// ── Composables ───────────────────────────────────────────────────────────────
const geo      = useGeocoding()
const { tintFor, darkTintFor, hueFor } = useTemperatureColor()
const tintHue = ref(212)
const { isDark } = useDarkMode()

// Tracks whichever temperature is currently driving bgColor, so the tint can
// be recomputed in the new palette if isDark flips mid-session (system theme
// change or crossing the 7pm/6am boundary) without needing a fresh scroll/fetch.
const lastTintTemp = ref(20)

function tintForTemp(t: number): string {
  lastTintTemp.value = t
  tintHue.value = Math.round(hueFor(t))
  return isDark.value ? darkTintFor(t) : tintFor(t)
}

watch(isDark, () => {
  bgColor.value = tintForTemp(lastTintTemp.value)
})

// Written straight to the root element: binding these in the template would
// re-render this whole component every time scrolling changes the tint.
function applyTint() {
  const el = rootEl.value
  if (!el) return
  el.style.backgroundColor = bgColor.value
  el.style.setProperty('--tint-hue', String(tintHue.value))
}
watch([bgColor, tintHue], applyTint, { flush: 'post' })

// ── Browser chrome colour ─────────────────────────────────────────────────────
// Keeps the browser's top bar matched to whatever is on screen: the loading
// overlay's base colour while it covers the page, the temperature tint after.
// `theme-color` covers most browsers; Safari 26+ ignores it and reads the page
// background instead, hence the style on <html>.
const chromeColor = computed(() => {
  if (showLoading.value && !error.value) {
    // Mirrors --load-overlay-bg in the styles below.
    return isDark.value ? 'hsl(212 26% 12%)' : 'hsl(212 44% 95%)'
  }
  return bgColor.value
})

useHead({
  htmlAttrs: { style: () => `background-color: ${chromeColor.value}` },
  meta: [{ name: 'theme-color', content: chromeColor }],
})

// ── Date string ───────────────────────────────────────────────────────────────
const dateStr = computed(() => {
  const now = new Date()
  const months  = ['Jan.','Feb.','March','April','May','June','July','Aug.','Sept.','Oct.','Nov.','Dec.']
  const weekdays = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
  return `${weekdays[now.getDay()]}, ${months[now.getMonth()]} ${now.getDate()}`
})

// ── Indicator row ─────────────────────────────────────────────────────────────

// Pick a hazard-typed icon from the alert's short name (e.g. "Severe
// thunderstorm", "Blizzard", "Freezing rain"). Falls back to the generic
// warning triangle for anything unrecognised.
function alertIcon(text: string): string {
  const t = text.toLowerCase()
  if (/thunder|tornado/.test(t))                              return 'storm'
  if (/blizzard|snow|winter storm|flurr|freez|frost|ice|arctic|cold|wind chill/.test(t)) return 'snow'
  if (/rain|flood/.test(t))                                   return 'rain'
  if (/wind|gale|squall|suetes|outflow/.test(t))              return 'wind'
  if (/fog/.test(t))                                          return 'fog'
  if (/heat|hot|humidex/.test(t))                             return 'sun'
  return 'alert'
}

// CSS custom property that tints the alert icon, label and overlay by the
// alert's ECCC severity (yellow / orange / red → moderate / severe / extreme).
const ALERT_ACCENT: Record<AlertSeverity, string> = {
  moderate: 'var(--accent-alert-moderate)',
  severe:   'var(--accent-alert)',
  extreme:  'var(--accent-alert-extreme)',
}
const alertAccentColor = computed(
  () => ALERT_ACCENT[weatherData.value?.current.alertSeverity ?? 'severe'],
)

const indicators = computed(() => {
  if (!weatherData.value) return []
  const c = weatherData.value.current
  return [
    { key: 'rain',     icon: 'umbrella', value: `${c.rain}%`,      label: 'Precip',    accent: false },
    { key: 'wind',     icon: 'wind',     value: `${c.wind} km/h`,  label: `Wind · ${c.windDir}`, accent: false },
    { key: 'humidity', icon: 'humidity', value: `${c.humidity}%`,   label: 'Humidity',  accent: false },
    { key: 'aqi',      icon: 'leaf',     value: String(c.aqi ?? '—'),      label: c.aqiLabel,  accent: false },
    // Inline cell just flags that an alert exists (hazard-typed icon + red
    // "ALERT" label, no value line); the event name + full text live in the
    // tap-to-open overlay. Showing c.alertText here overflows the 1/5-width
    // column and shoves the neighbouring metric around.
    ...(c.alertActive ? [{ key: 'alert', icon: alertIcon(c.alertText), value: null, label: 'Alert', accent: true }] : []),
  ]
})

// ── Helpers ───────────────────────────────────────────────────────────────────
function formatAlertTime(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  })
}

// AQI 1–5 (Good → Very Poor) mapped to a green→red hue.
function aqiColor(aqi: number | null): string {
  if (aqi === null) return 'var(--fg-muted-text)'
  const colors: Record<number, string> = {
    1: '#4a9f5e', 2: '#8fae3f', 3: '#d4a017', 4: '#d4711f', 5: '#c2410c',
  }
  return colors[aqi] ?? '#777'
}

// Toggling the same metric again reverts the hourly column to its rain default.
function selectMetric(key: string) {
  if (!['rain', 'wind', 'humidity', 'aqi'].includes(key)) return
  selectedMetric.value = selectedMetric.value === key ? 'rain' : (key as typeof selectedMetric.value)
}

// Unit context shown once in the column header rather than repeated on every
// row, so per-row wind values can stay a plain "25 sw" instead of "25kph.sw".
// Humidity/AQI use their indicator icon instead of text (see metricUnitIcon).
const metricUnitLabel = computed(() => selectedMetric.value === 'wind' ? 'km/h' : '')

const metricUnitIcon = computed(() => {
  switch (selectedMetric.value) {
    case 'rain':     return 'umbrella'
    case 'humidity': return 'humidity'
    case 'aqi':      return 'leaf'
    default:         return null
  }
})

function hourlyMetricValue(h: WeatherHourly): string {
  switch (selectedMetric.value) {
    case 'wind':     return `${h.wind}`
    case 'humidity': return `${h.humidity}%`
    case 'aqi':      return String(h.aqi ?? '—')
    default:         return h.precip > 0 ? `${h.precip}%` : ''
  }
}

// Rain and humidity are both plain percentages, so they get distinct hues
// (blue vs. teal) to stay visually distinguishable even though only one is
// ever shown at a time.
function hourlyMetricColor(h: WeatherHourly): string {
  if (selectedMetric.value === 'aqi') return aqiColor(h.aqi)
  if (selectedMetric.value === 'humidity') return 'var(--accent-humidity)'
  return 'var(--accent-rain)'
}

function condIconName(cond: string, isNight: boolean): string {
  if (cond === 'clear') return isNight ? 'moon' : 'sun'
  if (cond === 'partly') return isNight ? 'partlyNight' : 'partly'
  return cond
}

const CONDITION_LABELS: Record<string, string> = {
  sun: 'Clear', moon: 'Clear', partly: 'Partly cloudy', partlyNight: 'Partly cloudy',
  cloudy: 'Cloudy', rain: 'Rain', drizzle: 'Drizzle', freezingRain: 'Freezing rain',
  storm: 'Thunderstorm', snow: 'Snow', fog: 'Fog',
}

// Header label, keyed by conditionCode (the icon-keyed map above is for tooltips).
const HEADER_CONDITION_LABELS: Record<string, string> = {
  clear: 'Clear', partly: 'Partly cloudy', cloudy: 'Overcast', fog: 'Fog',
  drizzle: 'Drizzle', rain: 'Rain', freezingRain: 'Freezing rain',
  snow: 'Snow', storm: 'Thunderstorm',
}

// The daily conditionCode is derived from Open-Meteo's WMO weather_code, which
// can disagree with its own precipitation_probability_max (e.g. "cloudy" on a
// day that's 100% likely to rain). Above the threshold, force the rain icon so
// the icon and the percentage agree.
function dailyIconName(d: WeatherDaily): string {
  const dry = ['clear', 'partly', 'cloudy', 'fog']
  if (d.precip >= 50 && dry.includes(d.conditionCode)) return 'rain'
  return condIconName(d.conditionCode, false)
}

// Current condition, or the selected future day's forecast. Hidden while loading
// or while the city is being edited.
const headerConditionLabel = computed(() => {
  const w = weatherData.value
  if (!w || loading.value || editingCity.value) return ''
  let code = w.current.conditionCode
  const d = selectedDay.value
  if (d) {
    code = d.precip >= 50 && ['clear', 'partly', 'cloudy', 'fog'].includes(d.conditionCode) ? 'rain' : d.conditionCode
  }
  return HEADER_CONDITION_LABELS[code] ?? ''
})

// ── Weather fetch (cache-first) ───────────────────────────────────────────────
// Fresh cache: shown as is. Stale cache (10–60 min): shown at once, refreshed in
// the background. Only a miss raises the loading overlay.
let loadId = 0

async function loadWeather(loc: GeoLocation) {
  // Identifies the latest call, so a slow response for a previous city (or its
  // background refresh) can't overwrite the current one.
  const id = ++loadId
  error.value = null
  selectedDayIdx.value = null
  showAlert.value = false
  selectedMetric.value = 'rain'

  const cached = cache.get(loc.lat, loc.lon)
  loading.value = !cached
  if (cached) {
    weatherData.value = cached.data
    bgColor.value = tintForTemp(cached.data.current.temp)
    if (!cached.stale) return
  }

  try {
    const data = keepKnownAlerts(await fetchWeatherData(loc), cached?.data)
    cache.set(loc.lat, loc.lon, data)
    if (id !== loadId) return
    if (cached) {
      applyRefresh(data)
    } else {
      weatherData.value = data
      bgColor.value = tintForTemp(data.current.temp)
    }
  } catch (err: unknown) {
    // A failed background refresh keeps the stale data on screen.
    if (id !== loadId || cached) return
    const msg = (err as { data?: { message?: string } })?.data?.message
    error.value = msg ?? 'Failed to load weather. Check your connection and try again.'
  } finally {
    if (id === loadId) loading.value = false
  }
}

/** Swaps in fresh data without disturbing the user's selected day or scroll position. */
function applyRefresh(data: WeatherData) {
  const day = selectedDay.value?.day
  weatherData.value = data
  if (day) {
    // Re-find by date: the list shifts by one if midnight passed since it was cached.
    const idx = data.daily.findIndex(d => d.day === day)
    selectedDayIdx.value = idx === -1 ? null : idx
  }
  nextTick(tintFromScroll)
}

// ── City edit ─────────────────────────────────────────────────────────────────
function openCityEdit() {
  editingCity.value = true
  searchQuery.value = location.value.name
  cancelSearch()
  searchResults.value = []
  nextTick(() => {
    cityInputEl.value?.focus()
    cityInputEl.value?.select()
  })
}

let searchTimer: ReturnType<typeof setTimeout> | null = null
// Bumped whenever a search is superseded, so a slow older response is ignored.
let searchSeq = 0
// The text searchResults belongs to; it lags the input during the debounce.
let resultsQuery = ''

function cancelSearch() {
  if (searchTimer) clearTimeout(searchTimer)
  searchSeq++
}

function onCityInput() {
  cancelSearch()
  const seq = searchSeq
  const q = searchQuery.value.trim()
  if (q.length < 2) { searchResults.value = []; return }
  searchTimer = setTimeout(async () => {
    let results: GeoLocation[] = []
    try { results = await geo.searchCity(q) }
    catch { /* no suggestions */ }
    if (seq !== searchSeq) return
    searchResults.value = results
    resultsQuery = q
  }, 300)
}

async function selectLocation(loc: GeoLocation) {
  location.value = loc
  storage.save(loc)
  editingCity.value = false
  searchResults.value = []
  searchQuery.value = ''
  await loadWeather(loc)
}

async function commitCity(val: string) {
  const trimmed = val.trim()
  if (!trimmed) {
    editingCity.value = false
    searchResults.value = []
    searchQuery.value = ''
    return
  }

  // Use the first dropdown result if it matches what was typed
  if (searchResults.value.length > 0 && resultsQuery === trimmed) {
    await selectLocation(searchResults.value[0]!)
    return
  }

  // Otherwise geocode the typed name
  cancelSearch()
  const seq = searchSeq
  try {
    const results = await geo.searchCity(trimmed)
    if (seq !== searchSeq) return
    if (results.length > 0) {
      await selectLocation(results[0]!)
    } else {
      // Not found — keep current location
      editingCity.value = false
      searchQuery.value = ''
      searchResults.value = []
    }
  } catch {
    if (seq !== searchSeq) return
    editingCity.value = false
    searchQuery.value = ''
    searchResults.value = []
  }
}

function onCityKey(e: KeyboardEvent) {
  if (e.key === 'Enter') { e.preventDefault(); commitCity(searchQuery.value) }
  else if (e.key === 'Escape') {
    cancelSearch()
    editingCity.value = false
    searchResults.value = []
    searchQuery.value = ''
  }
}

function onCityBlur() {
  // Timeout lets @mousedown.prevent on dropdown items run first
  setTimeout(() => {
    if (editingCity.value) commitCity(searchQuery.value)
  }, 150)
}

// ── Hourly filtered to selected day (or first 24 h when none selected) ────────
// Compared on the API's city-local `day`, never the browser's own date. The
// daily list starts tomorrow, so its first day straddles `hourly` and `forecast`.
const selectedDay = computed(() =>
  selectedDayIdx.value === null ? null : weatherData.value?.daily[selectedDayIdx.value] ?? null)

const allHourly = computed(() => {
  const w = weatherData.value
  return w ? [...w.hourly, ...w.forecast] : []
})

const displayedHourly = computed(() => {
  const day = selectedDay.value?.day
  return day ? allHourly.value.filter(h => h.day === day) : weatherData.value?.hourly ?? []
})

const hourlyLabel = computed(() => selectedDay.value?.dayLabel ?? 'Hourly')

// A day is clickable when there are hourly entries for it.
const daysWithHourly = computed(() => new Set(allHourly.value.map(h => h.day)))

function dayHasHourly(i: number): boolean {
  const day = weatherData.value?.daily[i]?.day
  return day !== undefined && daysWithHourly.value.has(day)
}

function selectDay(i: number) {
  if (!dayHasHourly(i)) return
  selectedDayIdx.value = selectedDayIdx.value === i ? null : i
  nextTick(() => {
    hourlyEl.value?.scrollTo({ top: 0 })
    const first = displayedHourly.value[0]
    bgColor.value = first
      ? tintForTemp(first.temp)
      : tintForTemp(weatherData.value?.current.temp ?? 20)
  })
}

// ── Hourly scroll → background tint ──────────────────────────────────────────
let scrollFrame = 0

function onHourlyScroll() {
  if (!scrollFrame) scrollFrame = requestAnimationFrame(tintFromScroll)
}

function tintFromScroll() {
  scrollFrame = 0
  const el = hourlyEl.value
  if (!el || !weatherData.value) return
  const hrs = displayedHourly.value
  if (!hrs.length) return
  // Measured rather than a fixed 44px: the UI may be zoomed on large screens.
  const rowH = el.scrollHeight / hrs.length
  if (!rowH) return
  const idx = Math.max(0, Math.min(hrs.length - 1, Math.round(el.scrollTop / rowH)))
  bgColor.value = tintForTemp(hrs[idx]!.temp)
}

// ── Large-screen scaling ──────────────────────────────────────────────────────
// Below an 800x820 viewport the scale is 1 and nothing is applied. Above it the
// whole UI is zoomed (damped growth, capped at 1.6x). The factor is published
// as --ui-zoom; `.weather-app > *` consumes it, so overlays that mount later
// (alert modal, loading skeleton) are scaled too.
const rootEl = ref<HTMLElement | null>(null)

function applyZoom() {
  const el = rootEl.value
  if (!el) return
  // Damped (45% of the proportional growth) and capped at 1.6x to keep it modest.
  const raw = Math.min(window.innerWidth / 800, window.innerHeight / 820)
  const z = Math.max(1, Math.min(1.6, 1 + (raw - 1) * 0.45))
  if (z > 1.02) el.style.setProperty('--ui-zoom', String(z))
  else el.style.removeProperty('--ui-zoom')
}

// ── Initial load ──────────────────────────────────────────────────────────────
loadWeather(location.value)

onMounted(() => {
  applyTint() // before anything reads layout, so the first tint doesn't animate in
  applyZoom()
  cache.sweep()
  window.addEventListener('resize', applyZoom)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', applyZoom)
  cancelAnimationFrame(scrollFrame)
})
</script>

<template>
  <div
    ref="rootEl"
    :class="{ dark: isDark }"
    class="weather-app"
    style="height:100vh;display:flex;justify-content:center;color:var(--fg-primary);font-family:'Hanken Grotesk',system-ui,-apple-system,sans-serif;overflow:hidden;transition:background-color .55s ease;"
  >
    <div style="width:100%;max-width:540px;height:100%;display:flex;flex-direction:column;padding:0 30px;" :aria-busy="showLoading">

      <!-- ── HEADER ─────────────────────────────────────────────────────────── -->
      <header style="flex-shrink:0;text-align:left;padding-top:clamp(34px,6.5vh,76px);">

        <!-- Temperature + date/city row -->
        <div style="display:flex;align-items:stretch;gap:22px;">
          <!-- Temperature (click to toggle actual vs. feels-like everywhere) -->
          <button
            class="temp-btn"
            :disabled="!weatherData"
            :title="feelsLikeMode ? 'Showing feels-like temperatures — click for actual' : 'Click to show feels-like temperatures'"
            @click="feelsLikeMode = !feelsLikeMode"
          >
            {{ weatherData ? `${feelsLikeMode ? weatherData.current.feelsLike : weatherData.current.temp}°` : '—' }}
          </button>

          <!-- Date + city -->
          <div style="padding-top:clamp(4px,1vh,10px);min-width:0;flex:1;display:flex;flex-direction:column;">
            <div style="font-size:17px;font-weight:500;color:var(--fg-tertiary);letter-spacing:.2px;margin-bottom:5px;">
              {{ dateStr }}
            </div>

            <!-- City button or edit input -->
            <div style="position:relative;">
              <button
                v-if="!editingCity"
                class="city-btn"
                @click="openCityEdit"
              >
                {{ location.name }}
              </button>

              <template v-else>
                <input
                  ref="cityInputEl"
                  v-model="searchQuery"
                  class="city-input"
                  placeholder="Enter a city"
                  autocomplete="off"
                  spellcheck="false"
                  @input="onCityInput"
                  @keydown="onCityKey"
                  @blur="onCityBlur"
                />

                <!-- Search dropdown -->
                <div v-if="searchResults.length > 0" class="search-dropdown">
                  <button
                    v-for="result in searchResults"
                    :key="`${result.lat},${result.lon}`"
                    class="search-result"
                    @mousedown.prevent="selectLocation(result)"
                  >
                    <span class="result-name">{{ result.name }}</span>
                    <span class="result-meta">
                      <template v-if="result.state">{{ result.state }}, </template>{{ result.country }}
                    </span>
                  </button>
                </div>
              </template>
            </div>

            <div v-if="!editingCity && (feelsLikeMode || headerConditionLabel)" class="header-foot">
              <div v-if="feelsLikeMode" class="feels-like-tag">Feels like</div>
              <div v-if="headerConditionLabel" class="current-condition">{{ headerConditionLabel }}</div>
            </div>
          </div>
        </div>

        <!-- Indicator row -->
        <div v-if="weatherData" style="display:flex;justify-content:space-between;margin-top:clamp(24px,4vh,42px);">
          <div
            v-for="ind in indicators"
            :key="ind.key"
            class="indicator"
            :class="{ 'indicator--clickable': ind.key === 'alert' || ['rain','wind','humidity','aqi'].includes(ind.key) }"
            style="flex:1;display:flex;flex-direction:column;align-items:center;gap:6px;"
            @click="ind.key === 'alert' ? (showAlert = true) : selectMetric(ind.key)"
          >
            <WeatherIcon :name="ind.icon" :size="18" :style="{ color: ind.accent ? alertAccentColor : (ind.key === selectedMetric ? 'var(--fg-secondary)' : 'var(--fg-faint)') }" />
            <div v-if="ind.value != null" :style="{ fontSize: '14px', fontWeight: 600, color: 'var(--fg-secondary)', lineHeight: 1 }">
              {{ ind.value }}
            </div>
            <!-- keep the label baseline aligned with the value-bearing cells -->
            <div v-else aria-hidden="true" style="height:14px;"></div>
            <div :style="{ fontSize: '10px', fontWeight: 600, letterSpacing: '.09em', textTransform: 'uppercase', color: ind.accent ? alertAccentColor : 'var(--fg-muted)' }">
              {{ ind.label }}
            </div>
          </div>
        </div>

      </header>

      <!-- Error state -->
      <div
        v-if="error"
        style="flex:1;display:flex;align-items:center;justify-content:center;text-align:center;"
      >
        <div>
          <div style="font-size:15px;color:var(--fg-tertiary);margin-bottom:8px;">{{ error }}</div>
          <button class="retry-btn" @click="loadWeather(location)">Try again</button>
        </div>
      </div>

      <template v-else>
        <!-- ── FORECAST COLUMNS ─────────────────────────────────────────────── -->
        <div class="forecast-row" style="flex-shrink:0;display:flex;justify-content:center;gap:60px;margin-top:clamp(40px,7vh,72px);">

          <!-- 10-Day column (left) -->
          <section class="forecast-col" style="width:184px;flex-shrink:0;display:flex;flex-direction:column;min-height:0;">
            <div style="font-size:10px;font-weight:600;letter-spacing:.11em;text-transform:uppercase;color:var(--fg-muted);margin-bottom:12px;flex-shrink:0;">Ten day forecast</div>
            <div class="nb" style="height:308px;overflow-y:auto;">
              <div
                v-for="(d, i) in (weatherData?.daily ?? [])"
                :key="i"
                class="day-row"
                :class="{ 'day-row--selected': selectedDayIdx === i }"
                :style="{ cursor: dayHasHourly(i) ? 'pointer' : 'default' }"
                style="display:grid;grid-template-columns:34px 30px 1fr auto;align-items:center;column-gap:8px;height:44px;border-bottom:1px solid var(--border-row);"
                @click="selectDay(i)"
              >
                <div :style="{ fontSize:'14px', fontWeight: selectedDayIdx === i ? 600 : 500, color:'var(--fg-secondary)', width:'34px' }">{{ d.dayLabel }}</div>
                <div class="day-icon" :data-label="CONDITION_LABELS[dailyIconName(d)]" style="display:flex;justify-content:center;color:var(--icon-color);margin-left:8px;">
                  <WeatherIcon :name="dailyIconName(d)" :size="22" />
                </div>
                <div style="text-align:right;font-size:11px;font-weight:600;color:var(--accent-rain);">{{ d.precip > 0 ? `${d.precip}%` : '' }}</div>
                <div class="day-temp" style="text-align:right;white-space:nowrap;font-size:14px;letter-spacing:.01em;">
                  <span style="font-weight:600;color:var(--fg-bold);">{{ feelsLikeMode ? d.feelsLikeHigh : d.high }}°</span><span style="color:var(--fg-sep);font-weight:400;margin:0 3px;">/</span><span style="font-weight:400;color:var(--fg-low);">{{ feelsLikeMode ? d.feelsLikeLow : d.low }}°</span>
                </div>
              </div>
            </div>
          </section>

          <!-- Hourly column (right) -->
          <section class="forecast-col" style="width:184px;flex-shrink:0;display:flex;flex-direction:column;min-height:0;">
            <div style="display:grid;grid-template-columns:34px 1fr 40px 30px;column-gap:8px;margin-bottom:12px;flex-shrink:0;">
              <div style="grid-column:1 / 3;font-size:10px;font-weight:600;letter-spacing:.11em;text-transform:uppercase;color:var(--fg-muted);">{{ hourlyLabel }}</div>
              <div style="display:flex;justify-content:flex-end;">
                <WeatherIcon v-if="metricUnitIcon" :name="metricUnitIcon" :size="12" style="color:var(--fg-muted-text);" />
                <span v-else style="font-size:10px;font-weight:600;letter-spacing:.11em;text-transform:uppercase;color:var(--fg-muted-text);white-space:nowrap;">{{ metricUnitLabel }}</span>
              </div>
            </div>
            <div ref="hourlyEl" class="nb" style="height:308px;overflow-y:auto;" @scroll="onHourlyScroll">
              <template v-if="displayedHourly.length">
                <div
                  v-for="h in displayedHourly"
                  :key="h.dt"
                  class="hourly-row"
                  style="display:grid;grid-template-columns:34px 1fr 40px 30px;align-items:center;column-gap:8px;height:44px;border-bottom:1px solid var(--border-row);"
                >
                  <div :style="{ fontSize:'14px', fontWeight: h.label === 'Now' ? 700 : 500, color: h.label === 'Now' ? 'var(--fg-primary)' : 'var(--fg-hour-label)', width:'34px' }">
                    {{ h.label === 'Now' ? 'Now' : `${h.label}h` }}
                  </div>
                  <div style="display:flex;justify-content:center;color:var(--icon-color);">
                    <WeatherIcon :name="condIconName(h.conditionCode, h.isNight)" :size="22" />
                  </div>
                  <div style="text-align:right;font-size:11px;font-weight:600;white-space:nowrap;">
                    <template v-if="selectedMetric === 'wind'">
                      <span :style="{ color: hourlyMetricColor(h) }">{{ hourlyMetricValue(h) }}</span>
                      <span style="color:var(--fg-winddir);font-weight:600;text-transform:uppercase;font-size:9px;margin-left:2px;">{{ h.windDir }}</span>
                    </template>
                    <span v-else :style="{ color: hourlyMetricColor(h) }">{{ hourlyMetricValue(h) }}</span>
                  </div>
                  <div class="hourly-temp" style="text-align:right;font-size:14px;font-weight:600;color:var(--fg-bold);">{{ feelsLikeMode ? h.feelsLike : h.temp }}°</div>
                </div>
              </template>
              <div v-else-if="weatherData" style="height:100%;display:flex;align-items:center;justify-content:center;font-size:13px;color:var(--fg-empty);">
                No hourly data
              </div>
            </div>
          </section>

        </div>
      </template>


    </div>

    <!-- ── ALERT OVERLAY ────────────────────────────────────────────────────── -->
    <Transition name="alert-fade">
      <div
        v-if="showAlert && weatherData?.current.alertDetails.length"
        class="alert-overlay"
        @click.self="showAlert = false"
      >
        <div class="alert-card" :style="{ '--alert-accent': alertAccentColor }">
          <button class="alert-close" aria-label="Close" @click="showAlert = false">✕</button>
          <div class="alert-card__header">
            <WeatherIcon name="alert" :size="20" style="color:var(--alert-accent);" />
            <span class="alert-card__title">
              {{ weatherData.current.alertDetails.length > 1 ? `${weatherData.current.alertDetails.length} Active Alerts` : weatherData.current.alertDetails[0]!.event }}
            </span>
          </div>

          <div
            v-for="(alert, i) in weatherData.current.alertDetails"
            :key="i"
            class="alert-item"
            :class="{ 'alert-item--divided': i > 0 }"
          >
            <div v-if="weatherData.current.alertDetails.length > 1" class="alert-item__title">{{ alert.event }}</div>
            <div class="alert-card__meta">
              {{ formatAlertTime(alert.start) }} – {{ formatAlertTime(alert.end) }}
            </div>
            <div class="alert-card__sender">{{ alert.senderName }}</div>
            <div class="alert-card__desc">{{ alert.description }}</div>
          </div>
        </div>
      </div>
    </Transition>

  <!-- ── LOADING OVERLAY (full-viewport) ─────────────────────────────────── -->
  <Transition name="load-fade">
    <div v-if="showLoading && !error" class="load-overlay" aria-hidden="true">
      <div class="load-overlay__inner">
        <!-- Header skeleton -->
        <div style="flex-shrink:0;padding-top:clamp(34px,6.5vh,76px);">
          <div style="display:flex;align-items:flex-start;gap:22px;">
            <div class="sk sk--temp" />
            <div style="padding-top:12px;display:flex;flex-direction:column;gap:10px;">
              <div class="sk" style="width:118px;height:13px;border-radius:6px;" />
              <div class="sk" style="width:148px;height:22px;border-radius:7px;animation-delay:.1s;" />
            </div>
          </div>
          <!-- Indicators skeleton -->
          <div style="display:flex;justify-content:space-between;margin-top:clamp(24px,4vh,42px);">
            <div v-for="n in 5" :key="n" style="flex:1;display:flex;flex-direction:column;align-items:center;gap:8px;">
              <div class="sk sk--circle" />
              <div class="sk" style="width:42px;height:13px;border-radius:5px;animation-delay:.08s;" />
              <div class="sk sk--light" style="width:28px;height:8px;border-radius:4px;animation-delay:.14s;" />
            </div>
          </div>
        </div>
        <!-- Forecast skeleton -->
        <div style="flex-shrink:0;display:flex;justify-content:space-between;gap:60px;margin-top:clamp(40px,7vh,72px);">
          <div v-for="col in 2" :key="col" style="width:184px;flex-shrink:0;">
            <div class="sk" style="width:56px;height:10px;border-radius:5px;margin-bottom:14px;" />
            <div v-for="row in 7" :key="row" class="sk-row">
              <div class="sk" style="width:30px;height:13px;border-radius:5px;" />
              <div class="sk sk--circle sk--light" style="animation-delay:.1s;" />
              <div class="sk" style="width:40px;height:13px;border-radius:5px;animation-delay:.05s;" />
            </div>
          </div>
        </div>
      </div>
    </div>
  </Transition>
  </div>
</template>

<style scoped>
.weather-app {
  --fg-primary: #111;
  --fg-secondary: #1a1a1a;
  --fg-tertiary: hsl(var(--tint-hue) 14% 40%);
  --fg-muted: hsl(var(--tint-hue) 14% 42%);
  --fg-muted-text: hsl(var(--tint-hue) 14% 48%);
  --fg-faint: hsl(var(--tint-hue) 12% 32%);
  --icon-color: #2a2a2a;
  --fg-bold: #141414;
  --fg-low: hsl(var(--tint-hue) 14% 42%);
  --fg-sep: hsl(var(--tint-hue) 16% 60%);
  --fg-hour-label: hsl(var(--tint-hue) 12% 34%);
  --fg-winddir: hsl(var(--tint-hue) 14% 44%);
  --fg-empty: hsl(var(--tint-hue) 14% 44%);
  --accent-alert-moderate: #b45309;  /* ECCC yellow  — advisory / special statement */
  --accent-alert: #c2410c;           /* ECCC orange  — watch / warning (default) */
  --accent-alert-extreme: #b91c1c;   /* ECCC red     — severe / extreme warning */
  --accent-rain: #6aa0d4;
  --accent-humidity: #4ba69a;
  --border-row: hsl(var(--tint-hue) 30% 25% / 0.12);
  --border-col: hsl(var(--tint-hue) 30% 25% / 0.16);
  --border-divider: hsl(var(--tint-hue) 30% 25% / 0.14);
  --border-input: hsl(var(--tint-hue) 30% 25% / 0.3);
  --surface-card: #fff;
  --surface-hover-a: #f8f8f8;
  --surface-hover-b: #f5f5f5;
  --surface-hover-c: #f2f2f2;
  --surface-hover-d: #e6e6e6;
  --row-hover: rgba(0, 0, 0, 0.03);
  --overlay-bg: rgba(20, 15, 10, 0.35);
  --desc-text: #333;
  --city-hover: #000;
  --sk-bg: rgba(17, 17, 17, 0.06);
  --sk-bg-light: rgba(17, 17, 17, 0.05);
  --sk-row-border: rgba(0, 0, 0, 0.035);
  --load-overlay-bg: hsl(212 44% 95%);
  --tint-breathe-a: hsl(212 38% 96.5%);
  --tint-breathe-b: hsl(212 50% 93.5%);
}

.weather-app.dark {
  --fg-primary: #f3f6f8;
  --fg-secondary: #e9edf1;
  --fg-tertiary: #7c8791;
  --fg-muted: #5c686f;
  --fg-muted-text: #5c686f;
  --fg-faint: #8c99a3;
  --icon-color: #c3ccd2;
  --fg-bold: #eef2f4;
  --fg-low: #5c686f;
  --fg-sep: #3f4a52;
  --fg-hour-label: #8a959d;
  --fg-winddir: #5c686f;
  --fg-empty: #5c686f;
  --accent-alert-moderate: #d9a441;
  --accent-alert: #e2643a;
  --accent-alert-extreme: #f2564a;
  --accent-rain: #7cb0e0;
  --accent-humidity: #5cb8ab;
  --border-row: rgba(255, 255, 255, 0.06);
  --border-col: rgba(255, 255, 255, 0.08);
  --border-divider: rgba(255, 255, 255, 0.08);
  --border-input: rgba(255, 255, 255, 0.18);
  --surface-card: #1c1f24;
  --surface-hover-a: rgba(255, 255, 255, 0.05);
  --surface-hover-b: rgba(255, 255, 255, 0.06);
  --surface-hover-c: rgba(255, 255, 255, 0.08);
  --surface-hover-d: rgba(255, 255, 255, 0.14);
  --row-hover: rgba(255, 255, 255, 0.04);
  --overlay-bg: rgba(0, 0, 0, 0.6);
  --desc-text: #cfd3d8;
  --city-hover: #fff;
  --sk-bg: rgba(255, 255, 255, 0.07);
  --sk-bg-light: rgba(255, 255, 255, 0.05);
  --sk-row-border: rgba(255, 255, 255, 0.05);
  --load-overlay-bg: hsl(212 26% 12%);
  --tint-breathe-a: hsl(212 26% 12%);
  --tint-breathe-b: hsl(212 32% 15%);
}

.city-btn {
  background: none;
  border: none;
  font-family: inherit;
  font-size: 24px;
  font-weight: 600;
  color: var(--fg-secondary);
  letter-spacing: -0.01em;
  cursor: pointer;
  padding: 0;
  text-align: left;
  line-height: 1;
}
.city-btn:hover { color: var(--city-hover); }

.temp-btn {
  background: none;
  border: none;
  font-family: inherit;
  font-size: clamp(94px, 17vw, 126px);
  font-weight: 200;
  line-height: .84;
  letter-spacing: -0.045em;
  color: var(--fg-primary);
  cursor: pointer;
  padding: 0;
  margin-left: 0;
  transition: color .15s ease;
}
.temp-btn:disabled { cursor: default; }

.header-foot {
  margin-top: auto;
  display: flex;
  align-items: baseline;
  gap: 8px;
  white-space: nowrap;
  padding-bottom: 6px; /* optical: lands on the temperature's baseline */
}

.current-condition {
  font-size: 18px;
  font-weight: 400;
  line-height: 1;
  color: var(--fg-secondary);
}
.header-foot:has(.feels-like-tag) .current-condition { font-size: 15px; }
.header-foot:has(.feels-like-tag) .feels-like-tag { font-size: 10px; }

.feels-like-tag {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: .08em;
  text-transform: uppercase;
  color: var(--accent-rain);
}

.city-input {
  font-family: inherit;
  font-size: 24px;
  font-weight: 600;
  color: var(--fg-primary);
  background: transparent;
  border: none;
  border-bottom: 1.5px solid var(--border-input);
  outline: none;
  padding: 0 0 2px;
  width: 100%;
  line-height: 1;
}

.search-dropdown {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  min-width: 240px;
  background: var(--surface-card);
  border: 1px solid var(--border-col);
  border-radius: 10px;
  box-shadow: 0 4px 24px rgba(0, 0, 0, 0.1);
  overflow: hidden;
  z-index: 100;
}

.search-result {
  display: flex;
  flex-direction: column;
  gap: 1px;
  width: 100%;
  padding: 10px 14px;
  text-align: left;
  background: none;
  border: none;
  cursor: pointer;
  font-family: inherit;
  border-bottom: 1px solid var(--border-row);
}
.search-result:last-child { border-bottom: none; }
.search-result:hover { background: var(--surface-hover-a); }

.result-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--fg-secondary);
  line-height: 1.3;
}
.result-meta {
  font-size: 12px;
  font-weight: 500;
  color: var(--fg-tertiary);
}

.retry-btn {
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
  color: var(--fg-secondary);
  background: none;
  border: 1.5px solid var(--border-input);
  border-radius: 8px;
  padding: 8px 20px;
  cursor: pointer;
}
.retry-btn:hover { background: var(--surface-hover-b); }

.indicator--clickable { cursor: pointer; }

/* Large-screen scaling: --ui-zoom is only set above 800x820 (see applyZoom). */
.weather-app > * { zoom: var(--ui-zoom, 1); }

.alert-overlay {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: var(--overlay-bg);
}

.alert-card {
  position: relative;
  width: 100%;
  max-width: 380px;
  max-height: 80vh;
  overflow-y: auto;
  background: var(--surface-card);
  border-radius: 16px;
  padding: 24px 22px;
  box-shadow: 0 12px 48px rgba(0, 0, 0, 0.22);
}

.alert-close {
  position: absolute;
  top: 14px;
  right: 14px;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: none;
  background: var(--surface-hover-c);
  color: var(--fg-faint);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}
.alert-close:hover { background: var(--surface-hover-d); }

.alert-card__header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-right: 28px;
}
.alert-card__title {
  font-size: 17px;
  font-weight: 700;
  color: var(--fg-secondary);
}
.alert-card__meta {
  margin-top: 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--alert-accent, var(--accent-alert));
}
.alert-card__sender {
  margin-top: 4px;
  font-size: 12px;
  font-weight: 500;
  color: var(--fg-tertiary);
}
.alert-card__desc {
  margin-top: 14px;
  font-size: 14px;
  line-height: 1.55;
  color: var(--desc-text);
  white-space: pre-line;
}

.alert-item--divided {
  margin-top: 20px;
  padding-top: 18px;
  border-top: 1px solid var(--border-divider);
}
.alert-item__title {
  font-size: 14px;
  font-weight: 700;
  color: var(--fg-secondary);
  text-transform: capitalize;
}

.alert-fade-enter-active,
.alert-fade-leave-active { transition: opacity .2s ease; }
.alert-fade-enter-from,
.alert-fade-leave-to { opacity: 0; }

.day-icon { position: relative; }
.day-icon::after {
  content: attr(data-label);
  position: absolute;
  left: 100%;
  top: 50%;
  transform: translateY(-50%);
  margin-left: 6px;
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--surface-card);
  color: var(--fg-secondary);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
  box-shadow: 0 1px 4px rgba(0, 0, 0, .15);
  opacity: 0;
  pointer-events: none;
  transition: opacity .12s ease;
  z-index: 2;
}
@media (hover: hover) { .day-icon:hover::after { opacity: 1; } }

.day-row { transition: background .15s ease; }
.day-row:hover { background: var(--row-hover); }
.day-row--selected { position: relative; }
.day-row--selected::after {
  content: '';
  position: absolute;
  bottom: -1px;
  left: 0;
  right: -30px;
  height: 2px;
  background: var(--fg-secondary);
  z-index: 1;
}

.forecast-col:first-child { position: relative; }
.forecast-col:first-child::after {
  content: '';
  position: absolute;
  right: -30px; /* half of the 60px gap */
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--border-col);
}

@keyframes tintBreathe {
  0%, 100% { background-color: var(--tint-breathe-a); }
  50%       { background-color: var(--tint-breathe-b); }
}
@keyframes skpulse {
  0%, 100% { opacity: .5; }
  50%       { opacity: .9; }
}

.load-overlay {
  position: fixed;
  inset: 0;
  display: flex;
  justify-content: center;
  overflow: hidden;
  background: var(--load-overlay-bg);
  animation: tintBreathe 4.5s ease-in-out infinite;
  pointer-events: none;
}
.load-overlay__inner {
  width: 100%;
  max-width: 540px;
  padding: 0 30px;
  display: flex;
  flex-direction: column;
}

.load-fade-leave-active { transition: opacity .55s ease; }
.load-fade-leave-to     { opacity: 0; }

.sk {
  background: var(--sk-bg);
  animation: skpulse 1.9s ease-in-out infinite;
}
.sk--light  { background: var(--sk-bg-light); }
.sk--temp   { width: 186px; height: 104px; border-radius: 14px; flex-shrink: 0; }
.sk--circle { width: 20px; height: 20px; border-radius: 50%; flex-shrink: 0; }

.sk-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 44px;
  border-bottom: 1px solid var(--sk-row-border);
}

@media (max-width: 480px) {
  .forecast-row { gap: 16px !important; }
  .forecast-col:first-child { width: auto !important; flex: 1 1 0 !important; min-width: 0; max-width: 50%; }
  .forecast-col:first-child::after { right: -8px; } /* half of the 16px gap */
  .forecast-col:last-child  { width: auto !important; flex: 0 0 auto !important; }
  .hourly-row { grid-template-columns: 34px 1fr 34px 30px !important; }
  .day-row--selected::after { right: -8px; }
  .day-row { column-gap: 4px !important; }
  .day-temp, .hourly-temp { font-size: 12px !important; }
}

@media (min-width: 481px) {
  /* Above the 480px breakpoint, .forecast-row's fixed-width columns no
     longer fill the row, so justify-content: center insets them 26px
     from the container edge. Match that so the temperature lines up
     with the 7-day column below it. */
  .temp-btn { margin-left: 26px; }
}
</style>
