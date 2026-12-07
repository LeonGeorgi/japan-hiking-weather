import type { ForecastState } from '../weather/useForecast'
import { formatFetchedAt, formatForecastDate, isForecastStale } from '../weather/presentation'
import styles from './MapControls.module.css'

interface MapControlsProps {
  forecast: ForecastState
  selectedDate: string
  onDateChange: (date: string) => void
  surfaceOpacity: number
  onSurfaceOpacityChange: (opacity: number) => void
}

export default function MapControls({ forecast, selectedDate, onDateChange, surfaceOpacity, onSurfaceOpacityChange }: MapControlsProps) {
  const { snapshot, status } = forecast
  const modelRun = snapshot?.modelRuns[snapshot.dates.indexOf(selectedDate)]
  const msm = modelRun?.model === 'jma_msm'

  return (
    <header className={styles.controls} aria-label="Weather and date selection">
      <h1 className={styles.title}>Hiking Weather</h1>

      <label className={styles.field}>
        Hiking date
        <select
          value={selectedDate}
          onChange={(event) => onDateChange(event.target.value)}
          disabled={!snapshot}
        >
          {!snapshot && <option value="">No data yet</option>}
          {snapshot?.dates.map((date) => (
            <option key={date} value={date}>{formatForecastDate(date)}</option>
          ))}
        </select>
      </label>

      <div className={styles.opacity}>
        <label htmlFor="surface-opacity">Opacity <output htmlFor="surface-opacity">{Math.round(surfaceOpacity * 100)}%</output></label>
        <input id="surface-opacity" type="range" min="0" max="0.7" step="0.05" value={surfaceOpacity} onChange={(event) => onSurfaceOpacityChange(Number(event.target.value))} />
      </div>

      <details>
        <summary>Options</summary>
        <div className={styles.panel}>
          <p>Zoom in and click a summit for details.</p>
          <p>Select score factors in the legend panel. Active weights are normalised to 100%. Click a summit for individual scores and weights.</p>
          <p>With precipitation enabled, thunderstorms, freezing precipitation and, unless snow is allowed, snow cover or fresh snow set the score to 0. Missing required data means no rating.</p>
          {modelRun && <p>Weather: {msm ? 'JMA MSM (5 km), supplemented by IFS' : 'ECMWF IFS (9 km)'} via <a href="https://open-meteo.com/en/docs/jma-api" target="_blank" rel="noreferrer">Open-Meteo</a>. Model run: {formatFetchedAt(modelRun.time)} JST. Temperatures adjusted for elevation.</p>}
          {snapshot && <p>Snow cover: <time dateTime={snapshot.snowCover.date}>{snapshot.snowCover.date}</time> · <a href="https://nsidc.org/data/g02156/versions/1" target="_blank" rel="noreferrer">NOAA/USNIC IMS</a> · 1 km. Current analysis, not a forecast.</p>}
          <p>Small snow patches, ice and trail closures are not covered.</p>
          {snapshot && <p>Data updated: <time dateTime={snapshot.fetchedAt}>{formatFetchedAt(snapshot.fetchedAt)}</time> JST</p>}
        </div>
      </details>

      <div className={styles.status} aria-live="polite">
        {status === 'loading' && <p>Loading weather data …</p>}
        {status === 'error' && <p>{snapshot ? 'Update failed. The last loaded data is still displayed.' : 'Weather data is not yet available.'}</p>}
        {snapshot && isForecastStale(snapshot) && <p>The forecast is out of date. Check the data timestamp under Options.</p>}
      </div>
    </header>
  )
}
