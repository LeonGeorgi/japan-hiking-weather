import { useState } from 'react'
import MapView from './components/MapView'
import MapControls from './components/MapControls'
import MapLegend from './components/MapLegend'
import { useForecast } from './weather/useForecast'
import { defaultForecastDate } from './weather/presentation'
import { ALL_FACTOR_MASK } from './weather/config'
import styles from './App.module.css'

export default function App() {
  const forecast = useForecast()
  const [requestedDate, setRequestedDate] = useState('')
  const [surfaceOpacity, setSurfaceOpacity] = useState(0.4)
  const [allowSnow, setAllowSnow] = useState(false)
  const [activeMask, setActiveMask] = useState(ALL_FACTOR_MASK)
  const dates = forecast.snapshot?.dates ?? []
  const selectedDate = dates.includes(requestedDate) ? requestedDate : defaultForecastDate(dates)

  return (
    <div className={styles.layout}>
      <MapControls forecast={forecast} selectedDate={selectedDate} onDateChange={setRequestedDate} surfaceOpacity={surfaceOpacity} onSurfaceOpacityChange={setSurfaceOpacity} />
      <main className={styles.mapArea} aria-label="Map">
        <MapView weather={forecast.snapshot} selectedDate={selectedDate} surfaceOpacity={surfaceOpacity} allowSnow={allowSnow} activeMask={activeMask} />
        <MapLegend activeMask={activeMask} onToggleFactor={(bit) => setActiveMask((current) => current ^ bit)} allowSnow={allowSnow} onAllowSnowChange={setAllowSnow} />
      </main>
    </div>
  )
}
