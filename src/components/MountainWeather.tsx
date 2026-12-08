import type { DailyWeather } from '../weather/schema'
import { formatWeatherValue, weatherCondition } from '../weather/presentation'
import styles from './MountainWeather.module.css'

interface MountainWeatherProps {
  weather: DailyWeather | undefined
}

export default function MountainWeather({ weather }: MountainWeatherProps) {
  if (!weather) return null

  return (
    <details className={styles.section}>
      <summary>Full-day forecast</summary>
      <p className={styles.condition}>{weatherCondition(weather.code).label}</p>
      <dl className={styles.values}>
        <div><dt>Temperature</dt><dd>{formatWeatherValue(weather.temperatureMin, '°C')} to {formatWeatherValue(weather.temperatureMax, '°C')}</dd></div>
        <div><dt>Precipitation</dt><dd>{formatWeatherValue(weather.precipitation, 'mm / day')}</dd></div>
        <div><dt>Fresh snow</dt><dd>{formatWeatherValue(weather.snowfall, 'cm / day')}</dd></div>
        <div><dt>Wind, max.</dt><dd>{formatWeatherValue(weather.windMax, 'km/h')}</dd></div>
        <div><dt>Gusts, max.</dt><dd>{formatWeatherValue(weather.gustMax, 'km/h')}</dd></div>
      </dl>
      <p className={styles.source}>{weather.model === 'jma_msm' ? 'JMA MSM + IFS' : 'ECMWF IFS'}</p>
    </details>
  )
}
