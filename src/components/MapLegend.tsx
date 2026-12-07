import { formatHikingWindow, hikingFactors, hikingLegend } from '../weather/presentation'
import styles from './MapLegend.module.css'

interface MapLegendProps {
  children: ReactNode
  activeMask: number
  onToggleFactor: (bit: number) => void
  allowSnow: boolean
  onAllowSnowChange: (allowSnow: boolean) => void
}

export default function MapLegend({ children, activeMask, onToggleFactor, allowSnow, onAllowSnowChange }: MapLegendProps) {
  return (
    <section className={styles.legend} aria-label="Weather controls and legend">
      {children}
      <h2>Hiking score · 0–100</h2>
      <ul>
        {hikingLegend.map(({ range, label, color }) => (
          <li key={range}>
            <span className={styles.swatch} style={{ backgroundColor: color }} aria-hidden="true" />
            {range} · {label}
          </li>
        ))}
      </ul>
      <p>Transparent: no rating.<br />{formatHikingWindow()} during daylight.</p>
      <fieldset>
        <legend>Include in score</legend>
        {hikingFactors.map(({ key, label, bit }) => (
          <label key={key}>
            <input type="checkbox" checked={Boolean(activeMask & bit)} onChange={() => onToggleFactor(bit)} />
            {label}
          </label>
        ))}
      </fieldset>
      <label className={styles.snow}>
        <input type="checkbox" checked={allowSnow} onChange={(event) => onAllowSnowChange(event.target.checked)} />
        Allow snow
      </label>
    </section>
  )
}
import type { ReactNode } from 'react'
