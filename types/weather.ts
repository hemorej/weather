export interface GeoLocation {
  name: string
  country: string
  state?: string
  lat: number
  lon: number
}

export interface WeatherCurrent {
  temp: number
  feelsLike: number
  conditionCode: string
  isNight: boolean
  rain: number       // precipitation probability %
  wind: number       // km/h
  windDir: string
  humidity: number   // %
  aqi: number | null // null when unavailable; otherwise 1-5 badge scale derived from Open-Meteo's European AQI (1 = Good … 5 = Very Poor); see eaqiToFive() in server/api/weather.get.ts
  aqiLabel: string   // 'Good' | 'Fair' | 'Moderate' | 'Poor' | 'Very Poor', or 'AQI' when unavailable
  alertActive: boolean
  alertText: string  // 'None' or the alert's short name (from Environment Canada)
  alertSeverity: AlertSeverity  // highest severity among the active alerts (don't-care when !alertActive)
  alertDetails: WeatherAlertDetail[]  // all concurrently active alerts, not just the first
  alertsUnavailable: boolean // the alerts lookup failed, so alertActive: false doesn't mean there are none
}

// Normalised from Environment Canada's risk_colour_en (yellow / orange / red).
export type AlertSeverity = 'moderate' | 'severe' | 'extreme'

export interface WeatherAlertDetail {
  event: string
  senderName: string
  severity: AlertSeverity
  start: number        // unix timestamp (seconds UTC)
  end: number          // unix timestamp (seconds UTC)
  description: string
}

export interface WeatherHourly {
  dt: number         // unix timestamp (seconds UTC)
  day: string        // calendar date in the city's timezone, e.g. '2026-08-25'; matches WeatherDaily.day
  label: string      // 'Now' | '14' | '09'
  isNight: boolean
  temp: number
  feelsLike: number
  conditionCode: string
  precip: number     // precipitation probability %
  wind: number       // km/h
  windDir: string    // 8-point compass, lowercase (e.g. 'w', 'ne')
  humidity: number   // %
  aqi: number | null // null past the 7-day air-quality horizon or when unavailable; otherwise 1-5 badge scale (see WeatherCurrent.aqi), matched to the nearest hourly air-quality reading
}

export interface WeatherDaily {
  dt: number         // unix timestamp (seconds UTC)
  day: string        // calendar date in the city's timezone, e.g. '2026-08-25'
  dayLabel: string   // 'Mon' | 'Tue' | …
  conditionCode: string
  precip: number
  low: number
  high: number
  // From Open-Meteo's daily apparent_temperature_min / _max.
  feelsLikeLow: number
  feelsLikeHigh: number
}

export interface WeatherData {
  current: WeatherCurrent
  hourly: WeatherHourly[]     // 1-hour intervals, next 24 h
  forecast: WeatherHourly[]   // 1-hour intervals beyond the first 24 h (same Open-Meteo hourly series); with `hourly`, backs the "future day clicked" view
  daily: WeatherDaily[]       // up to 10 days, starting the day after hourly[0] in the city's timezone
}

export interface WeatherCache {
  timestamp: number
  data: WeatherData
}
