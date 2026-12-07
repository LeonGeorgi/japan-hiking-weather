import type { HikingWeather } from '../weather/schema'
import { activeHikingFactors, formatHikingFactor, formatHikingWindow, formatWeatherValue, hikingAssessment, hikingCondition } from '../weather/presentation'
import styles from './HikingConditions.module.css'

interface HikingConditionsProps {
  weather: HikingWeather | null | undefined
  allowSnow: boolean
  activeMask: number
}

const warningLabels = {
  thunderstorm: 'Model indicates thunderstorms',
  freezingRain: 'Freezing precipitation',
  snow: 'Fresh snow during hiking hours',
  snowCover: 'Snow cover detected (current analysis)',
  wetCold: 'Wet and cold conditions',
}

export default function HikingConditions({ weather, allowSnow, activeMask }: HikingConditionsProps) {
  const assessment = hikingAssessment(weather, allowSnow, activeMask)
  const condition = hikingCondition(assessment.score)
  const factors = activeHikingFactors(activeMask)
  const weakestScore = Math.min(...factors.filter(({ weight }) => weight > 0).map(({ key }) => assessment.factors[key] ?? Infinity))
  const weakest = factors.filter(({ key, weight }) => weight > 0 && assessment.factors[key] === weakestScore)
  const details = weather ? {
    wind: `Max. wind ${formatWeatherValue(weather.windMax, 'km/h')}, gusts ${formatWeatherValue(weather.gustMax, 'km/h')}`,
    rain: `${formatWeatherValue(weather.precipitation, 'mm')} total, peak hour ${formatWeatherValue(weather.precipitationMax, 'mm')}`,
    temperature: `Feels like ${formatWeatherValue(weather.feelsLikeMin, '°C')} to ${formatWeatherValue(weather.feelsLikeMax, '°C')}`,
    visibility: `Minimum visibility ${formatWeatherValue(weather.visibilityMin === null ? null : weather.visibilityMin / 1000, 'km')}`,
  } : null

  return (
    <section className={styles.section} aria-label="Hiking conditions">
      <h3 className={styles.title}>Hiking score</h3>
      <p className={styles.rating}>
        <strong style={{ color: condition.color }}>{assessment.score ?? '–'}<span> / 100</span></strong>
        <span>{condition.label}</span>
      </p>
      <p className={styles.secondary}>{`${formatHikingWindow()} · `}{weather ? `${weather.hours} h in daylight` : 'Hourly data unavailable'}</p>
      {weather && <p className={styles.secondary}>Current snow cover: {weather.snowCover === null ? 'unknown' : weather.snowCover ? 'snow detected' : 'no snow detected'}.</p>}
      {assessment.score === null ? (
        <p className={styles.note}>{activeMask === 0 ? 'Enable a factor in the formula to see a rating.' : 'Missing weather or snow-cover data prevents a full assessment.'}</p>
      ) : assessment.score < 100 && (
        <p className={styles.note}>Limited by: {weakest.map(({ label }) => label).join(', ')}.</p>
      )}
      {assessment.warnings.length > 0 && (
        <ul className={styles.warnings}>
          {assessment.warnings.map((warning) => <li key={warning}>{warningLabels[warning]}</li>)}
        </ul>
      )}
      {details && (
        <details className={styles.breakdown}>
          <summary>Score breakdown</summary>
          <dl className={styles.factors}>
            {factors.map(({ key, label, weight }) => (
              <div key={key}>
                <dt>{label} <span>{(weight * 100).toLocaleString('en-GB', { maximumFractionDigits: 1 })}%</span></dt>
                <dd>{weight > 0 ? `${formatHikingFactor(assessment.factors[key])} / 100` : 'Excluded'}</dd>
                <dd className={styles.detail}>{details[key]}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </section>
  )
}
