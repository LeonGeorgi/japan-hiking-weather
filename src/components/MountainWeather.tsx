import type { DailyWeather } from '../weather/schema'
import { formatForecastDate, formatWeatherValue, weatherCondition } from '../weather/presentation'
import styles from './MountainWeather.module.css'

interface MountainWeatherProps {
  date: string
  weather: DailyWeather | undefined
}

export default function MountainWeather({ date, weather }: MountainWeatherProps) {
  if (!weather) return <p className={styles.section}>No weather data available for this day.</p>

  return (
    <section className={styles.section} aria-label="Daily forecast">
      <h3 className={styles.title}>{formatForecastDate(date)} · JST</h3>
      <p className={styles.condition}>{weatherCondition(weather.code).label}</p>
      <dl className={styles.values}>
        <div><dt>Temperature</dt><dd>{formatWeatherValue(weather.temperatureMin, '°C')} to {formatWeatherValue(weather.temperatureMax, '°C')}</dd></div>
        <div><dt>Precipitation</dt><dd>{formatWeatherValue(weather.precipitation, 'mm / day')}</dd></div>
        <div><dt>Fresh snow</dt><dd>{formatWeatherValue(weather.snowfall, 'cm / day')}</dd></div>
        <div><dt>Wind, max.</dt><dd>{formatWeatherValue(weather.windMax, 'km/h')}</dd></div>
        <div><dt>Gusts, max.</dt><dd>{formatWeatherValue(weather.gustMax, 'km/h')}</dd></div>
      </dl>
      <p className={styles.source}>{weather.model === 'jma_msm' ? 'JMA MSM · 5 km · Gusts, visibility and thunderstorm indicators: IFS' : 'ECMWF IFS · 9 km'} · calculated locally from raw Open-Meteo data, with temperatures adjusted to summit elevation.</p>
      {weather.dailySupplemented && <p className={styles.source}>Hours outside the MSM run use IFS data. The hiking window is fully covered by MSM.</p>}
    </section>
  )
}
