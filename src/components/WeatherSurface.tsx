import { useEffect, useRef } from 'react'
import { TileLayer } from 'leaflet'
import { Pane, useMap } from 'react-leaflet'
import type { TerrainWeatherSurface } from '../weather/schema'
import { ALL_FACTOR_MASK } from '../weather/config'
import styles from './MapView.module.css'
import transparentTileUrl from '../assets/transparent-tile.svg'

interface WeatherSurfaceProps {
  opacity: number
  surface: TerrainWeatherSurface
  date: string
  allowSnow: boolean
  activeMask: number
}

export default function WeatherSurface(props: WeatherSurfaceProps) {
  return (
    <Pane name="weather-surface" className={styles.weatherSurface}>
      <TerrainTiles {...props} />
    </Pane>
  )
}

function TerrainTiles({ surface, date, opacity, allowSnow, activeMask }: WeatherSurfaceProps) {
  const map = useMap()
  const layer = useRef<TileLayer | null>(null)
  useEffect(() => {
    const tiles = new Set(surface.tiles)
    const variant = allowSnow ? 'snow-allowed/' : ''
    const factors = activeMask === ALL_FACTOR_MASK ? '' : `factors/${activeMask}/`
    const url = `${import.meta.env.BASE_URL}weather/${surface.path}/${variant}${factors}${date}/{z}/{x}/{y}.png`
    const current = new TileLayer(url, {
      pane: 'weather-surface', noWrap: true, minNativeZoom: surface.minZoom, maxNativeZoom: surface.zoom, maxZoom: 19,
      errorTileUrl: transparentTileUrl,
      attribution: 'Elevation: <a href="https://maps.gsi.go.jp/development/ichiran.html">GSI DEM</a> · Land mask: <a href="https://www.geoboundaries.org/">geoBoundaries</a> / MLIT',
    })
    const tileUrl = current.getTileUrl.bind(current)
    current.getTileUrl = (coords) => tiles.has(`${coords.z}/${coords.x}/${coords.y}`) ? tileUrl(coords) : transparentTileUrl
    current.addTo(map)
    layer.current = current
    return () => { current.remove(); layer.current = null }
  }, [map, surface, date, allowSnow, activeMask])
  useEffect(() => { layer.current?.setOpacity(opacity) }, [surface, date, opacity, allowSnow, activeMask])
  return null
}
