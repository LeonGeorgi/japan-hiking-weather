import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { writeWeatherSnapshot } from '../scripts/update-weather.ts'
import { readNativeWeatherSnapshot } from '../scripts/weather-native.ts'
import { addDays, dateInJapan, parseWeatherSnapshot } from '../src/weather/schema.ts'
import type { WeatherSnapshot } from '../src/weather/schema.ts'
import { activeHikingFactors, defaultForecastDate, formatFetchedAt, formatForecastDate, formatHikingFactor, formatHikingWindow, formatWeatherValue, hikingAssessment, hikingColor, hikingCondition, isForecastStale, weatherCondition } from '../src/weather/presentation.ts'

const now = new Date('2026-11-19T15:05:00Z')
const dates = Array.from({ length: 7 }, (_, index) => addDays('2026-11-20', index))

function snapshot(): WeatherSnapshot {
  return {
    version: 4, timezone: 'Asia/Tokyo',
    startedAt: now.toISOString(), fetchedAt: now.toISOString(), dates: [...dates],
    modelRuns: dates.map(() => ({ model: 'ecmwf_ifs', time: now.toISOString() })),
    surface: { source: 'gsi-dem', resolutionMetres: 250, minZoom: 5, zoom: 9, path: `surfaces/${'a'.repeat(32)}`, tiles: ['9/456/188', '5/28/11'] },
    snowCover: { source: 'ims', date: '2026-11-19', resolutionKm: 1 },
    forecasts: { '396': dates.map(() => ({
      model: 'ecmwf_ifs', dailySupplemented: false, code: 0, temperatureMin: -10, temperatureMax: -4,
      precipitation: 0, snowfall: 0, windMax: 20, gustMax: 40,
      hiking: { hours: 8, temperatureMin: -8, feelsLikeMin: -12, feelsLikeMax: -8,
        precipitation: 0, precipitationMax: 0, snowfall: 0, snowCover: false, windMax: 20, gustMax: 40, visibilityMin: 10000, codes: [0], assessments: {
          snowExcluded: { score: 64, scores: [null, ...Array(15).fill(64)], factors: { wind: 70, rain: 100, temperature: 20, visibility: 100 }, warnings: [] },
          snowAllowed: { score: 64, scores: [null, ...Array(15).fill(64)], factors: { wind: 70, rain: 100, temperature: 20, visibility: 100 }, warnings: [] },
        } },
    })) },
  }
}

test('Japan dates cross midnight independently of the runner timezone', () => {
  assert.equal(dateInJapan(new Date('2026-11-19T14:59:59Z')), '2026-11-19')
  assert.equal(dateInJapan(now), '2026-11-20')
  assert.equal(addDays('2028-02-28', 1), '2028-02-29')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
})

test('local forecast validation preserves missing inputs and rejects invalid source metadata', () => {
  const data = snapshot()
  data.forecasts['396'][0].temperatureMax = null
  data.forecasts['396'][0].hiking!.visibilityMin = null
  assert.deepEqual(parseWeatherSnapshot(data), data)
  assert.throws(() => parseWeatherSnapshot({ ...data, version: 1 }), /Unsupported/)
  assert.throws(() => parseWeatherSnapshot({ ...data, modelRuns: dates.map(() => ({ model: 'best_match', time: now.toISOString() })) }), /Invalid model runs/)
  assert.throws(() => parseWeatherSnapshot({ ...data, dates: [...dates].reverse() }), /consecutive/)
  data.forecasts['396'][0].hiking!.windMax = -1
  assert.throws(() => parseWeatherSnapshot(data), /Invalid forecast/)
  data.forecasts['396'][0].hiking = null
  data.forecasts['396'][0].model = 'jma_msm'
  data.forecasts['396'][0].dailySupplemented = true
  assert.doesNotThrow(() => parseWeatherSnapshot(data))
  assert.throws(() => parseWeatherSnapshot({ ...data, forecasts: { '396': data.forecasts['396'].map(day => ({ ...day, dailySupplemented: 'yes' })) } }), /Invalid forecast/)
})

test('the current format requires tiles and snow data', () => {
  const data = snapshot()
  for (const surface of [undefined, { ...data.surface, path: '../outside' }, { ...data.surface, tiles: ['9/512/188'] }]) {
    assert.throws(() => parseWeatherSnapshot({ ...data, surface }), /Invalid terrain/)
  }
  assert.throws(() => parseWeatherSnapshot({ ...data, snowCover: undefined }), /Invalid snow cover/)
  assert.throws(() => parseWeatherSnapshot({ ...data, modelRuns: [] }), /Invalid model runs/)
  const hiking = data.forecasts['396'][0].hiking!
  for (const snowCover of [true, false, null]) {
    hiking.snowCover = snowCover
    assert.doesNotThrow(() => parseWeatherSnapshot(data))
  }
  assert.throws(() => parseWeatherSnapshot({ ...data, forecasts: { '396': dates.map(() => ({ ...data.forecasts['396'][0], hiking: { ...hiking, snowCover: undefined } })) } }), /Invalid forecast/)
})

test('the browser selects the imported assessment without recalculating it', () => {
  const weather = snapshot().forecasts['396'][0].hiking!
  weather.assessments.snowExcluded = { score: 0, scores: [null, ...Array(15).fill(0)], factors: { wind: 70, rain: 0, temperature: 20, visibility: 100 }, warnings: ['snowCover'] }
  assert.equal(hikingAssessment(weather, false), weather.assessments.snowExcluded)
  assert.equal(hikingAssessment(weather, true), weather.assessments.snowAllowed)
  assert.equal(hikingAssessment(undefined, false).score, null)
  weather.assessments.snowExcluded.scores[1] = 70
  assert.equal(hikingAssessment(weather, false, 1).score, 70)
  assert.equal(hikingAssessment(weather, false, 0).score, null)
  assert.equal(hikingAssessment(weather, false, 1).warnings[0], 'snowCover')
  assert.throws(() => parseWeatherSnapshot({ ...snapshot(), forecasts: { '1': dates.map(() => ({ ...snapshot().forecasts['396'][0], hiking: { ...weather, assessments: undefined } })) } }), /Invalid forecast/)
})

test('surface colors and number formatting preserve the agreed thresholds', () => {
  assert.deepEqual(hikingColor(19), [190, 18, 60])
  assert.deepEqual(hikingColor(20), [234, 88, 12])
  assert.deepEqual(hikingColor(56), [202, 138, 4])
  assert.deepEqual(hikingColor(60), [101, 163, 13])
  assert.deepEqual(hikingColor(80), [21, 128, 61])
  assert.equal(hikingCondition(null).label, 'Not rated')
  assert.equal(formatHikingFactor(0), '0')
  assert.equal(formatHikingFactor(0.25), '0.3')
  assert.equal(formatHikingFactor(0.001), '< 0.1')
  assert.equal(formatHikingFactor(null), '–')
})

test('factor selection normalises display weights and requires complete imported combinations', () => {
  const factors = activeHikingFactors(5)
  assert.equal(factors.find(({ key }) => key === 'rain')!.weight, 0)
  assert.ok(Math.abs(factors.find(({ key }) => key === 'wind')!.weight - 35 / 55) < 1e-12)
  assert.ok(Math.abs(factors.reduce((sum, { weight }) => sum + weight, 0) - 1) < 1e-12)
  assert.ok(activeHikingFactors(0).every(({ weight }) => weight === 0))
  for (const scores of [undefined, [null], [100, ...Array(15).fill(64)]]) {
    const data = snapshot()
    Object.assign(data.forecasts['396'][0].hiking!.assessments.snowExcluded, { scores })
    assert.throws(() => parseWeatherSnapshot(data), /Invalid forecast/)
  }
})

test('the importer publishes forecasts and model metadata without native raster files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hiking-import-test-'))
  try {
    const data = snapshot()
    await writeFile(join(directory, 'manifest.json'), JSON.stringify({ modelRuns: data.modelRuns, surface: data.surface, snowCover: data.snowCover }))
    await writeFile(join(directory, 'forecasts.json'), JSON.stringify(data.forecasts))
    const result = await readNativeWeatherSnapshot(directory, dates, now.toISOString())
    assert.deepEqual(result.forecasts, data.forecasts)
    assert.deepEqual(result.modelRuns, data.modelRuns)
    assert.equal('grid' in result, false)
    data.forecasts['396'][0].temperatureMin = 100
    await writeFile(join(directory, 'forecasts.json'), JSON.stringify(data.forecasts))
    await assert.rejects(readNativeWeatherSnapshot(directory, dates, now.toISOString()), /Invalid forecast/)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('invalid updates leave the last valid forecast file intact', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hiking-weather-test-'))
  const path = join(directory, 'forecast.json')
  try {
    const data = snapshot()
    await writeWeatherSnapshot(path, data)
    const original = await readFile(path, 'utf8')
    assert.deepEqual(parseWeatherSnapshot(JSON.parse(original)), data)
    const invalid = structuredClone(data)
    invalid.forecasts['396'][0].temperatureMin = 100
    await assert.rejects(writeWeatherSnapshot(path, invalid), /Invalid forecast/)
    assert.equal(await readFile(path, 'utf8'), original)
    assert.deepEqual(await readdir(directory), ['forecast.json'])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('missing values stay missing, while zero and freezing temperatures remain visible', () => {
  assert.equal(formatWeatherValue(null, '°C'), '–')
  assert.equal(formatWeatherValue(0, 'mm'), '0 mm')
  assert.equal(formatWeatherValue(-10.5, '°C'), '-10.5 °C')
  assert.equal(weatherCondition(0).label, 'Clear / fair')
  assert.equal(weatherCondition(null).label, 'No data')
  assert.equal(weatherCondition(97).label, 'Thunderstorm')
  assert.equal(weatherCondition(85).label, 'Snow')
})

test('day selection rolls forward and stale datasets are labeled', () => {
  const data = snapshot()
  assert.equal(formatForecastDate('2026-11-20'), 'Fri 20 Nov')
  assert.equal(formatFetchedAt(now.toISOString()), '20/11, 00:05')
  assert.equal(formatHikingWindow(), '08:00–16:00 JST')
  assert.equal(defaultForecastDate(dates, now), '2026-11-20')
  assert.equal(defaultForecastDate(dates, new Date('2026-11-21T00:00:00Z')), '2026-11-21')
  assert.equal(defaultForecastDate(dates, new Date('2026-12-01T00:00:00Z')), '2026-11-26')
  assert.equal(isForecastStale(data, new Date('2026-11-19T16:00:00Z')), false)
  assert.equal(isForecastStale(data, new Date('2026-11-21T00:00:00Z')), true)
})
