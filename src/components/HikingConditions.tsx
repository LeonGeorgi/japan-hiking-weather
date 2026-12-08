import type { HikingFactor, HikingWeather } from '../weather/schema'
import { activeHikingFactors, formatForecastDate, formatHikingFactor, formatHikingWindow, formatWeatherValue, hikingAssessment, hikingCondition } from '../weather/presentation'
import styles from './HikingConditions.module.css'

interface HikingConditionsProps {
  date: string
  weather: HikingWeather | null | undefined
  allowSnow: boolean
  activeMask: number
}

const warningLabels = {
  thunderstorm: 'Thunderstorms',
  freezingRain: 'Freezing rain',
  snow: 'Fresh snow',
  snowCover: 'Snow-covered ground',
  wetCold: 'Cold and wet',
}

export default function HikingConditions({ date, weather, allowSnow, activeMask }: HikingConditionsProps) {
  const assessment = hikingAssessment(weather, allowSnow, activeMask)
  const condition = hikingCondition(assessment.score)
  const factors = activeHikingFactors(activeMask)
  const factorScore = (key: HikingFactor) => {
    const active = factors.some((factor) => factor.key === key && factor.weight > 0)
    const [integer, fraction] = (active ? formatHikingFactor(assessment.factors[key]) : 'Excluded').split('.')
    return (
      <dd className={styles.factorScore} style={{ color: active ? hikingCondition(assessment.factors[key]).color : undefined }}>
        <span>{integer}</span><span>{fraction && `.${fraction}`}</span>
      </dd>
    )
  }

  return (
    <section className={styles.section} aria-label="Hiking conditions">
      <div className={styles.overview}>
        <div>
          <h3 className={styles.title}>{formatForecastDate(date)}</h3>
          <p className={styles.secondary}>{condition.label}</p>
        </div>
        <strong className={styles.rating} style={{ color: condition.color }} aria-label={`Hiking score: ${assessment.score ?? 'Not rated'}`}>
          {assessment.score ?? '–'}<span> / 100</span>
        </strong>
      </div>
      <p className={styles.secondary}>{formatHikingWindow()}{weather && ` · ${weather.hours} h daylight`}</p>
      {assessment.score === null && (
        <p className={styles.note}>{activeMask === 0 ? 'Select a score factor.' : 'Incomplete weather or snow data.'}</p>
      )}
      {assessment.warnings.length > 0 && (
        <ul className={styles.warnings}>
          {assessment.warnings.map((warning) => <li key={warning}>{warningLabels[warning]}</li>)}
        </ul>
      )}
      {weather && (
        <dl className={styles.factors}>
          <div><dt>Feels like</dt><dd>{formatWeatherValue(weather.feelsLikeMin, '°C')} to {formatWeatherValue(weather.feelsLikeMax, '°C')}</dd>{factorScore('temperature')}</div>
          <div><dt>Wind / gusts</dt><dd>{formatWeatherValue(weather.windMax, 'km/h')} / {formatWeatherValue(weather.gustMax, 'km/h')}</dd>{factorScore('wind')}</div>
          <div><dt>Rain / peak hour</dt><dd>{formatWeatherValue(weather.precipitation, 'mm')} / {formatWeatherValue(weather.precipitationMax, 'mm')}</dd>{factorScore('rain')}</div>
          <div><dt>Visibility</dt><dd>{formatWeatherValue(weather.visibilityMin === null ? null : weather.visibilityMin / 1000, 'km')}</dd>{factorScore('visibility')}</div>
          <div><dt>Current snow</dt><dd>{weather.snowCover === null ? 'Unknown' : weather.snowCover ? 'Detected' : 'Not detected'}</dd></div>
          {weather.snowfall !== 0 && <div><dt>Fresh snow</dt><dd>{formatWeatherValue(weather.snowfall, 'cm')}</dd></div>}
        </dl>
      )}
    </section>
  )
}
