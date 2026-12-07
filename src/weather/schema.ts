import { ALL_FACTOR_MASK, HIKING_WINDOW, HIKING_WEIGHTS, WEATHER_TIMEZONE } from './config.ts'

export type WeatherModel = 'ecmwf_ifs' | 'jma_msm'
export { HIKING_WINDOW, WEATHER_TIMEZONE }

export type HikingFactor = keyof typeof HIKING_WEIGHTS
const hikingWarnings = ['thunderstorm', 'freezingRain', 'snow', 'snowCover', 'wetCold'] as const
export interface HikingAssessment {
  score: number | null
  scores: (number | null)[]
  factors: Record<HikingFactor, number | null>
  warnings: (typeof hikingWarnings[number])[]
}

export interface HikingWeather {
  hours: number
  temperatureMin: number | null
  feelsLikeMin: number | null
  feelsLikeMax: number | null
  precipitation: number | null
  precipitationMax: number | null
  snowfall: number | null
  snowCover: boolean | null
  windMax: number | null
  gustMax: number | null
  visibilityMin: number | null
  codes: number[] | null
  assessments: { snowExcluded: HikingAssessment; snowAllowed: HikingAssessment }
}

export interface DailyWeather {
  model: WeatherModel
  dailySupplemented: boolean
  code: number | null
  temperatureMin: number | null
  temperatureMax: number | null
  precipitation: number | null
  snowfall: number | null
  windMax: number | null
  gustMax: number | null
  hiking: HikingWeather | null
}

export interface WeatherSnapshot {
  version: 4
  timezone: typeof WEATHER_TIMEZONE
  startedAt: string
  fetchedAt: string
  dates: string[]
  forecasts: Record<string, DailyWeather[]>
  modelRuns: { model: WeatherModel; time: string }[]
  surface: TerrainWeatherSurface
  snowCover: { source: 'ims'; date: string; resolutionKm: 1 }
}

export interface TerrainWeatherSurface {
  source: 'gsi-dem'
  resolutionMetres: 250
  minZoom: 5
  zoom: 9
  path: string
  tiles: string[]
}

export function dateInJapan(now = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: WEATHER_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

export function addDays(date: string, days: number): string {
  const result = new Date(`${date}T00:00:00Z`)
  result.setUTCDate(result.getUTCDate() + days)
  return result.toISOString().slice(0, 10)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value))
}

function isWeatherModel(value: unknown): value is WeatherModel {
  return value === 'ecmwf_ifs' || value === 'jma_msm'
}

function isDailyWeather(value: unknown): value is DailyWeather {
  if (!isRecord(value)) return false
  if (!isWeatherModel(value.model) || typeof value.dailySupplemented !== 'boolean') return false
  const fields = ['code', 'temperatureMin', 'temperatureMax', 'precipitation', 'snowfall', 'windMax', 'gustMax']
  if (!fields.every((field) => isNullableNumber(value[field]))) return false
  if (value.code !== null && (!Number.isInteger(value.code) || Number(value.code) < 0 || Number(value.code) > 99)) return false
  for (const field of ['precipitation', 'snowfall', 'windMax', 'gustMax']) {
    if (value[field] !== null && Number(value[field]) < 0) return false
  }
  if (value.hiking !== null && !isHikingWeather(value.hiking)) return false
  return value.temperatureMin === null || value.temperatureMax === null || Number(value.temperatureMin) <= Number(value.temperatureMax)
}

function isAssessment(value: unknown): value is HikingAssessment {
  if (!isRecord(value) || !isNullableNumber(value.score) || (value.score !== null
    && (!Number.isInteger(value.score) || value.score < 0 || value.score > 100)) || !isRecord(value.factors)) return false
  if (!Array.isArray(value.scores) || value.scores.length !== ALL_FACTOR_MASK + 1 || value.scores[0] !== null
    || value.scores[ALL_FACTOR_MASK] !== value.score || !value.scores.every((score) => isNullableNumber(score)
      && (score === null || (Number.isInteger(score) && score >= 0 && score <= 100)))) return false
  const factors = value.factors
  return Object.keys(HIKING_WEIGHTS).every((key) => isNullableNumber(factors[key])
    && (factors[key] === null || (Number(factors[key]) >= 0 && Number(factors[key]) <= 100)))
    && Array.isArray(value.warnings) && value.warnings.every((warning) => hikingWarnings.some((kind) => kind === warning))
}

function isHikingWeather(value: unknown): value is HikingWeather {
  if (!isRecord(value) || !Number.isInteger(value.hours) || Number(value.hours) < 1 || Number(value.hours) > HIKING_WINDOW.endHour - HIKING_WINDOW.startHour) return false
  if (value.snowCover !== null && typeof value.snowCover !== 'boolean') return false
  if (!isRecord(value.assessments) || !isAssessment(value.assessments.snowExcluded) || !isAssessment(value.assessments.snowAllowed)) return false
  const fields = ['temperatureMin', 'feelsLikeMin', 'feelsLikeMax', 'precipitation', 'precipitationMax', 'snowfall', 'windMax', 'gustMax', 'visibilityMin']
  if (!fields.every((field) => isNullableNumber(value[field]))) return false
  for (const field of ['precipitation', 'precipitationMax', 'snowfall', 'windMax', 'gustMax', 'visibilityMin']) {
    if (value[field] !== null && Number(value[field]) < 0) return false
  }
  if (value.feelsLikeMin !== null && value.feelsLikeMax !== null && Number(value.feelsLikeMin) > Number(value.feelsLikeMax)) return false
  return value.codes === null || (Array.isArray(value.codes) && value.codes.length > 0 && value.codes.every((code) => Number.isInteger(code) && code >= 0 && code <= 99))
}

export function parseWeatherSnapshot(value: unknown): WeatherSnapshot {
  if (!isRecord(value) || value.version !== 4 || value.timezone !== WEATHER_TIMEZONE) {
    throw new Error('Unsupported weather dataset')
  }
  if (typeof value.startedAt !== 'string' || typeof value.fetchedAt !== 'string' || !Number.isFinite(Date.parse(value.startedAt)) || !Number.isFinite(Date.parse(value.fetchedAt))) {
    throw new Error('Invalid weather timestamps')
  }
  const dates = value.dates
  if (!Array.isArray(dates) || dates.length === 0 || dates.length > 15 || !dates.every((date) => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date))) {
    throw new Error('Invalid forecast dates')
  }
  if (!dates.every((date, index) => date === addDays(dates[0], index))) {
    throw new Error('Forecast dates must be consecutive')
  }
  if (!isRecord(value.forecasts) || Object.keys(value.forecasts).length === 0) throw new Error('Missing summit forecasts')
  for (const [id, daily] of Object.entries(value.forecasts)) {
    if (!/^\d+$/.test(id) || !Array.isArray(daily) || daily.length !== dates.length || !daily.every(isDailyWeather)) {
      throw new Error(`Invalid forecast for summit ${id}`)
    }
  }
  if (!Array.isArray(value.modelRuns) || value.modelRuns.length !== dates.length || !value.modelRuns.every((run) =>
    isRecord(run) && isWeatherModel(run.model) && typeof run.time === 'string' && Number.isFinite(Date.parse(run.time)))) throw new Error('Invalid model runs')
  if (!isTerrainWeatherSurface(value.surface)) throw new Error('Invalid terrain weather surface')
  if (!isRecord(value.snowCover) || value.snowCover.source !== 'ims'
    || value.snowCover.resolutionKm !== 1 || typeof value.snowCover.date !== 'string'
    || !/^\d{4}-\d{2}-\d{2}$/.test(value.snowCover.date)) throw new Error('Invalid snow cover metadata')
  return value as unknown as WeatherSnapshot
}

function isTerrainWeatherSurface(value: unknown): value is TerrainWeatherSurface {
  if (!isRecord(value) || value.source !== 'gsi-dem' || value.resolutionMetres !== 250 || value.minZoom !== 5 || value.zoom !== 9
    || typeof value.path !== 'string' || !/^surfaces\/[a-f0-9]{32}$/.test(value.path)
    || !Array.isArray(value.tiles) || value.tiles.length === 0 || value.tiles.length > 3000) return false
  const unique = new Set(value.tiles)
  return unique.size === value.tiles.length && value.tiles.every((tile) => {
    if (typeof tile !== 'string' || !/^\d+\/\d+\/\d+$/.test(tile)) return false
    const [z, x, y] = tile.split('/').map(Number)
    return z >= 5 && z <= 9 && x < 2 ** z && y < 2 ** z
  })
}
