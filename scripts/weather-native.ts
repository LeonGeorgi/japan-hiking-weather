import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FORECAST_DAYS } from '../src/weather/config.ts'
import { addDays, dateInJapan, isRecord, parseWeatherSnapshot, WEATHER_TIMEZONE } from '../src/weather/schema.ts'
import type { WeatherSnapshot } from '../src/weather/schema.ts'
import { hikingColor } from '../src/weather/presentation.ts'

export async function readNativeWeatherSnapshot(directory: string, dates: string[], startedAt: string): Promise<WeatherSnapshot> {
  const manifest: unknown = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'))
  if (!isRecord(manifest)) throw new Error('Invalid native weather manifest')
  return parseWeatherSnapshot({
    version: 4, timezone: WEATHER_TIMEZONE,
    startedAt, fetchedAt: new Date().toISOString(), dates,
    forecasts: JSON.parse(await readFile(join(directory, 'forecasts.json'), 'utf8')),
    modelRuns: manifest.modelRuns, surface: manifest.surface, snowCover: manifest.snowCover,
  })
}

export async function fetchWeatherSnapshot(publicDirectory: string, now = new Date()): Promise<WeatherSnapshot> {
  const dates = Array.from({ length: FORECAST_DAYS }, (_, index) => addDays(dateInJapan(now), index))
  const directory = await mkdtemp(join(tmpdir(), 'hiking-weather-'))
  try {
    const palette = Array.from({ length: 256 }, (_, score) => score <= 100 ? [...hikingColor(score), 255] : [0, 0, 0, 0])
    await writeFile(join(directory, 'palette.json'), JSON.stringify(palette))
    const script = fileURLToPath(new URL('update-weather-native.py', import.meta.url))
    const args = ['run', '--python', '3.13', script, '--start', dates[0], '--output', directory]
    await new Promise<void>((resolve, reject) => {
      const child = spawn('uv', args, { stdio: 'inherit' })
      child.on('error', reject)
      child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`Native weather import exited with ${code}`)))
    })
    const snapshot = await readNativeWeatherSnapshot(directory, dates, now.toISOString())
    await mkdir(join(publicDirectory, 'surfaces'), { recursive: true })
    await rename(join(directory, 'surface'), join(publicDirectory, snapshot.surface.path))
    return snapshot
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
