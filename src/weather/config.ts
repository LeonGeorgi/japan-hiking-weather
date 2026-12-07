import config from './config.json' with { type: 'json' }

export const FORECAST_DAYS = config.forecastDays
export const WEATHER_TIMEZONE = config.timezone
export const HIKING_WINDOW = config.hikingWindow
export const HIKING_WEIGHTS = config.hikingWeights
export const ALL_FACTOR_MASK = (1 << Object.keys(HIKING_WEIGHTS).length) - 1
