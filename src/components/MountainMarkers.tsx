import { useState } from 'react'
import { icon } from 'leaflet'
import { Marker, LayerGroup, Popup, Tooltip, useMap, useMapEvents } from 'react-leaflet'
import { MOUNTAIN_MARKER_MIN_ZOOM } from '../map-settings'
import { mountains } from '../data/mountains'
import type { WeatherSnapshot } from '../weather/schema'
import { formatWeatherValue, hikingAssessment, hikingCondition } from '../weather/presentation'
import MountainWeather from './MountainWeather'
import HikingConditions from './HikingConditions'
import summitIconUrl from '../assets/summit.svg'
import styles from './MountainMarkers.module.css'

const summitIcon = icon({
  iconUrl: summitIconUrl,
  iconSize: [10, 10],
  iconAnchor: [5, 6],
  popupAnchor: [0, -5],
  tooltipAnchor: [5, 0],
})

interface MountainMarkersProps {
  weather: WeatherSnapshot | null
  selectedDate: string
  allowSnow: boolean
  activeMask: number
}

export default function MountainMarkers({ weather, selectedDate, allowSnow, activeMask }: MountainMarkersProps) {
  const map = useMap()
  const [visible, setVisible] = useState(() => map.getZoom() >= MOUNTAIN_MARKER_MIN_ZOOM)
  useMapEvents({
    zoomend: () => setVisible(map.getZoom() >= MOUNTAIN_MARKER_MIN_ZOOM),
  })
  const dayIndex = weather?.dates.indexOf(selectedDate) ?? -1

  return (
    <LayerGroup attribution='Summits: <a href="https://web2.gsi.go.jp/kihonjohochousa/kihonjohochousa41139.html">GSI</a> | Weather: <a href="https://open-meteo.com/">Open-Meteo</a> / <a href="https://www.jma.go.jp/">JMA</a> / <a href="https://www.ecmwf.int/en/forecasts/datasets/open-data">ECMWF</a>'>
      {visible && mountains.map((mountain) => {
        const daily = weather?.forecasts[String(mountain.id)]?.[dayIndex]
        const hiking = daily?.hiking
        const assessment = hikingAssessment(hiking, allowSnow, activeMask)
        const condition = hikingCondition(assessment.score)
        return (
          <Marker
            key={mountain.id}
            position={mountain.position}
            icon={summitIcon}
            title={`${mountain.name} · ${mountain.elevation} m`}
            alt={mountain.name}
          >
            <Tooltip>
              <span lang="ja">{mountain.name}</span>
              <br />
              {assessment.score === null ? condition.label : `${assessment.score} / 100 · ${condition.label}`}
              {hiking && (
                <>
                  <br />
                  Feels like {formatWeatherValue(hiking.feelsLikeMin, '°C')} to {formatWeatherValue(hiking.feelsLikeMax, '°C')}
                  <br />
                  Wind {formatWeatherValue(hiking.windMax, 'km/h')} · Rain {formatWeatherValue(hiking.precipitation, 'mm')}
                </>
              )}
            </Tooltip>
            <Popup className={styles.popup} minWidth={320} maxWidth={400} maxHeight={520}>
              <header className={styles.header}>
                <h2 lang="ja">{mountain.name}</h2>
                <p>{mountain.elevation.toLocaleString('en-GB')} m · <span lang="ja">{mountain.prefecture}</span></p>
              </header>
              <HikingConditions date={selectedDate} weather={hiking} allowSnow={allowSnow} activeMask={activeMask} />
              <MountainWeather weather={daily} />
            </Popup>
          </Marker>
        )
      })}
    </LayerGroup>
  )
}
