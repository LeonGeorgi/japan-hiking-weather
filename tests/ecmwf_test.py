# /// script
# requires-python = ">=3.13"
# dependencies = ["omfiles==1.2.0", "aiohttp==3.14.5", "numpy==2.5.5", "pillow==12.0.0", "rasterio==1.5.2"]
# ///
import datetime as dt
import importlib.util
import io
import pathlib
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
import aiohttp
from PIL import Image

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "scripts"))
spec = importlib.util.spec_from_file_location("surface", pathlib.Path(__file__).resolve().parents[1] / "scripts/update-weather-native.py")
surface = importlib.util.module_from_spec(spec)
spec.loader.exec_module(surface)
import jma_msm
import weather_calculations as calc
import terrain_surface as terrain
from snow_cover import SnowCover
from weather_scoring import assess_weather, assessment_at, geometric_score
from rasterio.transform import from_origin


class ScoringTests(unittest.TestCase):
    def assessments(self, **overrides):
        weather = {"hours": 8, "temperatureMin": 15, "feelsLikeMin": 15, "feelsLikeMax": 18,
                   "precipitation": 0, "precipitationMax": 0, "snowfall": 0, "snowCover": False,
                   "windMax": 5, "gustMax": 10, "visibilityMin": 20000, "codes": [0], **overrides}
        codes = weather.pop("codes")
        batch = {key: np.array([value], dtype=np.float64) for key, value in weather.items()}
        batch["codes"] = np.array([codes or [np.nan]], dtype=np.float64)
        return [assessment_at(result, 0) for result in assess_weather(batch)]

    def test_geometric_mean_preserves_examples_true_zero_and_unknown(self):
        factors = {"wind": [100, 100, 100, 100, 0], "rain": [100, 20, 5, 0, np.nan],
                   "temperature": [100] * 5, "visibility": [100] * 5}
        np.testing.assert_allclose(geometric_score(factors), [100, 57, 35, 0, np.nan], equal_nan=True)

    def test_disabled_factors_do_not_contribute_and_remaining_weights_are_normalised(self):
        factors = {"wind": [80, 0, np.nan], "rain": [0, 100, 100], "temperature": [100] * 3, "visibility": [100] * 3}
        np.testing.assert_allclose(geometric_score(factors, 1), [80, 0, np.nan], equal_nan=True)
        np.testing.assert_allclose(geometric_score(factors, 2), [0, 100, 100])
        np.testing.assert_allclose(geometric_score(factors, 5), [87, 0, np.nan], equal_nan=True)
        self.assertTrue(np.isnan(geometric_score(factors, 0)).all())
        for mask in range(1, 16):
            self.assertEqual(geometric_score({key: np.array([100.]) for key in factors}, mask)[0], 100)

    def test_imported_combinations_keep_snow_options_and_ignore_disabled_missing_inputs(self):
        excluded, allowed = self.assessments(snowCover=True)
        self.assertEqual(excluded["scores"][15], 0)
        self.assertEqual(allowed["scores"][15], 100)
        self.assertEqual(excluded["scores"][13], 100)  # Precipitation, including its snow exclusion, is disabled.
        self.assertIsNone(excluded["scores"][0])
        self.assertEqual(self.assessments(visibilityMin=None)[0]["scores"][7], 100)

    def test_ideal_weather_is_100_and_extreme_rain_or_gusts_exclude_hiking(self):
        self.assertEqual(self.assessments()[0]["score"], 100)
        for weather in [{"precipitation": 10, "precipitationMax": 10}, {"precipitation": 25}, {"gustMax": 80}]:
            self.assertEqual(self.assessments(**weather)[0]["score"], 0)

    def test_stronger_rain_wind_and_reduced_visibility_never_improve_the_score(self):
        for key, values in [("precipitation", [0, .2, .5, 1, 2, 5, 10, 25]),
                            ("windMax", [5, 10, 20, 30, 40, 50]),
                            ("visibilityMin", [20000, 10000, 5000, 1000, 200, 50])]:
            scores = [self.assessments(**{key: value})[0]["score"] for value in values]
            self.assertEqual(scores, sorted(scores, reverse=True))

    def test_cold_heat_and_wet_cold_keep_the_same_penalties(self):
        self.assertEqual(self.assessments(feelsLikeMin=-20)[0]["score"], 0)
        self.assertEqual(self.assessments(feelsLikeMax=35)[0]["score"], 0)
        dry = self.assessments(temperatureMin=4, feelsLikeMin=4)[0]
        wet = self.assessments(temperatureMin=4, feelsLikeMin=4, precipitation=1, precipitationMax=.5)[0]
        self.assertEqual(wet["factors"]["temperature"], dry["factors"]["temperature"] * .7)
        self.assertIn("wetCold", wet["warnings"])
        # float32 0.2 is slightly above 0.2 when read as a JavaScript Number.
        self.assertIn("wetCold", self.assessments(temperatureMin=4, precipitation=np.float32(.2))[0]["warnings"])

    def test_weather_codes_and_snowfall_preserve_exclusions(self):
        for code in [56, 57, 66, 67, 71, 73, 75, 77, 85, 86, 95, 96, 97, 99]:
            result = self.assessments(codes=[0, code])[0]
            self.assertEqual(result["score"], 0)
            self.assertTrue(result["warnings"])
        self.assertEqual(self.assessments(snowfall=.1)[0]["score"], 0)

    def test_missing_inputs_stay_unknown_instead_of_becoming_partial_high_scores(self):
        for key in ["temperatureMin", "feelsLikeMin", "feelsLikeMax", "precipitation", "precipitationMax",
                    "snowfall", "snowCover", "windMax", "gustMax", "visibilityMin", "codes"]:
            self.assertIsNone(self.assessments(**{key: None})[0]["score"], key)

    def test_snow_permission_keeps_other_weather_limits_and_all_warnings(self):
        for snow in [{"snowCover": True}, {"snowfall": .1}, {"codes": [71]}]:
            excluded, allowed = self.assessments(**snow)
            self.assertEqual(excluded["score"], 0)
            self.assertEqual(allowed["score"], 100)
            self.assertEqual(excluded["warnings"], allowed["warnings"])
            self.assertEqual(self.assessments(**snow, gustMax=80)[1]["score"], 0)
        for key in ["snowCover", "snowfall"]:
            self.assertEqual(self.assessments(**{key: None})[1]["score"], 100)
        for code in [66, 95]:
            self.assertEqual(self.assessments(snowCover=True, codes=[code])[1]["score"], 0)


class NativeWeatherTests(unittest.TestCase):
    def test_three_and_six_hour_totals_preserve_water(self):
        axis = np.array([0, 3600, 14400, 36000])
        amounts = np.array([[1, 6, 12]], dtype=np.float32)
        targets = np.arange(3600, 36001, 3600)
        hourly = calc.resample(amounts, axis[1:], targets, 0, True, True, axis)
        np.testing.assert_allclose(hourly, [[1] + [2] * 9])
        self.assertAlmostEqual(float(hourly.sum()), 19)

    def test_instant_interpolation_and_interval_gust_maximum(self):
        times = np.array([0, 10800])
        np.testing.assert_allclose(calc.resample(np.array([[0, 30]]), times, np.array([3600, 7200]), 0), [[10, 20]])
        gust = calc.resample(np.array([[25]]), np.array([10800]), np.array([3600, 7200, 10800]), 0, "maximum", False, times)
        np.testing.assert_allclose(gust, [[25, 25, 25]])
        with self.assertRaises(ValueError):
            calc.resample(np.array([[25]]), np.array([10800]), np.array([14400]), 0, True, True, times)

    def test_daylight_filters_winter_evening_in_hokkaido(self):
        targets = np.array([dt.datetime(2026, 12, 21, h, tzinfo=surface.JST).timestamp() for h in [8, 16]])
        sun = calc.daylight(np.array([45.4]), np.array([141.7]), targets)
        np.testing.assert_array_equal(sun, [[True, False]])

    def test_hiking_window_excludes_rain_before_its_start(self):
        targets = np.array([dt.datetime(2026, 6, 21, h, tzinfo=surface.JST).timestamp() for h in range(8, 17)])
        fields = {name: np.zeros((1, 9), dtype=np.float32) for name in surface.FIELDS}
        fields["temperature_2m"][:] = 15
        fields["dew_point_2m"][:] = 5
        fields["visibility"][:] = 20000
        fields["precipitation"][0, 0] = 40  # 07–08 is outside 08–16.
        fields["precipitation"][0, 1:] = 2
        result = calc.summarize(fields, np.array([36.]), *calc.daylight_masks(np.array([36.]), np.array([138.]), targets), np.zeros(1))
        self.assertEqual(result["hours"][0], 8)
        self.assertEqual(result["precipitation"][0], 16)
        self.assertEqual(result["precipitationMax"][0], 2)
        self.assertTrue((result["codes"] == 0).all())

    def test_native_rows_retain_all_cells_and_geographic_order(self):
        rows = surface.japan_rows()
        self.assertEqual(sum(r["stop"] - r["start"] for r in rows), 68433)
        self.assertEqual(len(rows), 313)
        self.assertTrue(all(rows[i]["latitude"] > rows[i + 1]["latitude"] for i in range(len(rows) - 1)))
        self.assertTrue(all(r["west"] >= 122 and r["east"] <= 147 for r in rows))



class ModelRunTests(unittest.IsolatedAsyncioTestCase):
    async def test_msm_selects_latest_complete_window_and_retains_long_run_for_day_three(self):
        class Source:
            async def json(self, url):
                if url.endswith("latest.json"):
                    return {"reference_time": "2020-01-02T03:00:00Z"}
                stamp = dt.datetime.strptime(url.split("jma_msm/")[1].replace("/meta.json", ""), "%Y/%m/%d/%H00Z").replace(tzinfo=dt.timezone.utc)
                hours = 78 if stamp.hour in (0, 12) else 39
                return {"reference_time": stamp.isoformat(), "variables": list(jma_msm.FIELDS),
                        "valid_times": [(stamp + dt.timedelta(hours=h)).isoformat() for h in range(hours + 1)]}
        dates = [(dt.date(2020, 1, 2) + dt.timedelta(days=i)).isoformat() for i in range(7)]
        runs = await jma_msm.available_runs(Source(), dates, surface.JST)
        self.assertEqual([run[1]["reference_time"] if run else None for run in runs], [
            "2020-01-01T21:00:00+00:00", "2020-01-02T03:00:00+00:00", "2020-01-02T00:00:00+00:00",
            None, None, None, None])

    async def test_latest_run_is_used_only_when_it_covers_the_whole_hiking_window(self):
        class Source:
            async def json(self, url):
                reference = next((stamp for stamp, path in [
                    ("2020-01-02T00:00:00Z", "2020/01/02/0000Z"),
                    ("2020-01-01T12:00:00Z", "2020/01/01/1200Z"),
                ] if path in url), None)
                if reference is None:
                    raise aiohttp.ClientResponseError(None, (), status=404)
                start = dt.datetime.fromisoformat(reference.replace("Z", "+00:00"))
                return {"reference_time": reference, "crs_wkt": "O1280", "variables": list(surface.FIELDS),
                        "valid_times": [(start + dt.timedelta(hours=h)).isoformat() for h in range(0, 361, 6)]}
        dates = [(dt.date(2020, 1, 2) + dt.timedelta(days=i)).isoformat() for i in range(7)]
        runs = await surface.available_runs(Source(), dates)
        self.assertEqual(runs[0][1]["reference_time"], "2020-01-01T12:00:00Z")
        self.assertTrue(all(run[1]["reference_time"] == "2020-01-02T00:00:00Z" for run in runs[1:]))
        # Moving the configured window after the latest initialization must also
        # move today's run selection; no separate hardcoded morning cutoff.
        with patch.dict(surface.HIKING_WINDOW, {"startHour": 10, "endHour": 14}):
            later_window = await surface.available_runs(Source(), dates)
        self.assertTrue(all(run[1]["reference_time"] == "2020-01-02T00:00:00Z" for run in later_window))


class MsmTests(unittest.TestCase):
    def test_native_msm_grid_retains_5km_cells_and_north_to_south_order(self):
        rows = jma_msm.japan_rows()
        self.assertEqual(len(rows), 441)
        self.assertEqual(sum(row["count"] for row in rows), 176841)
        self.assertEqual(rows[0]["latitude"], 46)
        self.assertEqual(rows[-1]["latitude"], 24)
        self.assertEqual(rows[0]["west"], 122)
        self.assertEqual(rows[0]["west"] + (rows[0]["count"] - 1) * rows[0]["step"], 147)

    def test_ifs_supplements_are_sampled_from_the_nearest_native_cell(self):
        rows = [{"latitude": 2, "west": 10, "step": 1, "count": 2}, {"latitude": 1, "west": 10, "step": .5, "count": 3}]
        np.testing.assert_array_equal(calc.nearest_cells(rows, np.array([1.9, 1.1, 1.1]), np.array([10.9, 10.5, 11.])), [1, 3, 4])



class SummitTests(unittest.TestCase):
    def test_elevation_correction_handles_higher_lower_and_missing_terrain(self):
        fields = {"temperature_2m": np.full((3, 2), 10.), "dew_point_2m": np.full((3, 2), 5.),
                  "wind_gusts_10m": np.full((3, 2), 20.)}
        corrected = calc.correct_elevation(fields, np.array([1200., 2200., np.nan]), np.array([2200., 1200., 1000.]))
        np.testing.assert_allclose(corrected["temperature_2m"][:2], [[3.5, 3.5], [16.5, 16.5]])
        np.testing.assert_allclose(corrected["dew_point_2m"][:2], [[-1.5, -1.5], [11.5, 11.5]])
        self.assertTrue(np.isnan(corrected["temperature_2m"][2]).all())
        np.testing.assert_array_equal(fields["temperature_2m"], 10)
        np.testing.assert_array_equal(corrected["wind_gusts_10m"], fields["wind_gusts_10m"])

    def test_cell_selection_prefers_nearby_land_and_keeps_close_height_matches(self):
        rows = [{"latitude": lat, "west": 138.7, "step": .0625, "count": 3} for lat in [35.4, 35.35, 35.3]]
        terrain = np.full(9, -999.)
        terrain[4], terrain[1] = 100, 700
        cells, heights = calc.summit_cells(rows, terrain, np.array([35.35]), np.array([138.7625]), np.array([800.]))
        self.assertEqual(cells[0], 1)
        self.assertEqual(heights[0], 700)
        terrain[4] = 750
        self.assertEqual(calc.summit_cells(rows, terrain, np.array([35.35]), np.array([138.7625]), np.array([800.]))[0][0], 4)
        terrain[:] = -999
        self.assertEqual(calc.summit_cells(rows, terrain, np.array([35.35]), np.array([138.7625]), np.array([800.]))[1][0], 0)

    def test_daily_totals_use_midnight_boundaries_while_hiking_uses_daylight_window(self):
        midnight = dt.datetime(2026, 6, 21, tzinfo=surface.JST)
        targets = np.array([(midnight + dt.timedelta(hours=h)).timestamp() for h in range(25)])
        fields = {name: np.zeros((1, 25), dtype=np.float32) for name in surface.FIELDS}
        fields["temperature_2m"][:] = 15
        fields["dew_point_2m"][:] = 5
        fields["visibility"][:] = 20000
        fields["temperature_2m"][0, [0, 23, 24]] = [-6, 30, -99]
        fields["precipitation"][0, [0, 2, 8, 9, 16, 17, 24]] = [100, 50, 20, 1, 3, 40, 7]
        fields["wind_gusts_10m"][0, 2] = 50
        result = calc.summit_forecasts(fields, np.array([36.]), np.array([138.]), targets, "ecmwf_ifs", np.zeros(1))[0]
        self.assertEqual(result["temperatureMin"], -6)
        self.assertEqual(result["temperatureMax"], 30)
        self.assertEqual(result["precipitation"], 121)
        self.assertEqual(result["gustMax"], 180)
        self.assertEqual(result["hiking"]["precipitation"], 4)
        self.assertEqual(result["hiking"]["temperatureMin"], 15)
        self.assertEqual(result["hiking"]["hours"], 8)

    def test_msm_snow_and_weather_code_are_derived_after_height_correction(self):
        midnight = dt.datetime(2026, 6, 21, tzinfo=surface.JST)
        targets = np.array([(midnight + dt.timedelta(hours=h)).timestamp() for h in range(25)])
        raw = {name: np.zeros((1, 25), dtype=np.float32) for name in jma_msm.FIELDS}
        raw["temperature_2m"][:] = 8
        raw["relative_humidity_2m"][:] = 80
        raw["precipitation"][:] = 1
        fields = calc.derive_msm_fields(calc.correct_elevation(raw, np.array([1000.]), np.array([3000.])))
        fields["wind_gusts_10m"] = np.zeros((1, 25))
        fields["visibility"] = np.full((1, 25), 20000)
        result = calc.summit_forecasts(fields, np.array([36.]), np.array([138.]), targets, "jma_msm", np.zeros(1), np.zeros((1, 25)))[0]
        self.assertEqual(result["temperatureMin"], -5)
        self.assertAlmostEqual(result["snowfall"], 16.8, places=5)
        self.assertEqual(result["hiking"]["codes"], [0, 73])
        self.assertAlmostEqual(result["hiking"]["snowfall"], 5.6, places=5)
        fields["temperature_2m"][0, 12] = np.nan
        fields["dew_point_2m"][0, 12] = np.nan
        missing = calc.summit_forecasts(fields, np.array([36.]), np.array([138.]), targets, "jma_msm", np.zeros(1), np.zeros((1, 25)))[0]
        self.assertIsNone(missing["temperatureMin"])
        self.assertIsNone(missing["hiking"]["feelsLikeMin"])

    def test_snow_codes_and_surface_hazards_follow_the_same_hiking_intervals_as_amounts(self):
        midnight = dt.datetime(2026, 11, 26, tzinfo=surface.JST)
        targets = np.array([(midnight + dt.timedelta(hours=h)).timestamp() for h in range(25)])
        latitude, longitude = np.array([38.4554]), np.array([140.6199])
        for hour, included in [(8, False), (9, True), (16, True), (17, False)]:
            with self.subTest(hour=hour):
                raw = {name: np.zeros((1, 25), dtype=np.float32) for name in jma_msm.FIELDS}
                raw["temperature_2m"][:] = 2.9
                raw["relative_humidity_2m"][:] = 80
                raw["precipitation"][0, hour] = .1
                fields = calc.derive_msm_fields(calc.correct_elevation(raw, np.array([876.]), np.array([1500.])))
                fields["wind_gusts_10m"] = np.zeros((1, 25))
                fields["visibility"] = np.full((1, 25), 20000)
                thunder = np.zeros((1, 25))
                hiking = calc.summit_forecasts(fields, latitude, longitude, targets, "jma_msm", np.zeros(1), thunder)[0]["hiking"]
                self.assertAlmostEqual(hiking["precipitation"], .1 if included else 0)
                self.assertAlmostEqual(hiking["snowfall"], .07 if included else 0)
                self.assertEqual(71 in hiking["codes"], included)
                section = slice(8, 17)
                metrics = calc.summarize({name: values[:, section] for name, values in fields.items()}, latitude,
                                         *calc.daylight_masks(latitude, longitude, targets[section]), np.zeros(1), thunder[:, section])
                self.assertEqual(71 in metrics["codes"][0], included)

    def test_hiking_start_retains_instant_fog_and_thunder_when_previous_snow_is_excluded(self):
        midnight = dt.datetime(2026, 11, 26, tzinfo=surface.JST)
        targets = np.array([(midnight + dt.timedelta(hours=h)).timestamp() for h in range(25)])
        fields = {name: np.zeros((2, 25), dtype=np.float32) for name in surface.FIELDS}
        fields["temperature_2m"][:] = -1
        fields["dew_point_2m"][:] = -2
        fields["visibility"][:] = 20000
        fields["visibility"][0, 8] = 500
        fields["precipitation"][:, 8] = .1
        fields["snowfall_water_equivalent"][:, 8] = .1
        thunder = np.zeros((2, 25))
        thunder[1, 8] = 70
        forecasts = calc.summit_forecasts(fields, np.array([38.4554] * 2), np.array([140.6199] * 2), targets, "ecmwf_ifs", np.array([1, np.nan]), thunder)
        self.assertEqual(forecasts[0]["hiking"]["codes"], [0, 45])
        self.assertEqual(forecasts[1]["hiking"]["codes"], [0, 95])
        self.assertIs(forecasts[0]["hiking"]["snowCover"], True)
        self.assertIsNone(forecasts[1]["hiking"]["snowCover"])


class TerrainSurfaceTests(unittest.TestCase):
    def test_snow_cover_samples_land_snow_and_unknown_without_blending(self):
        cover = SnowCover(dt.date(2026, 12, 3), np.array([[2, 4, 0]], dtype=np.uint8), from_origin(130, 40, 1, 1), "EPSG:4326")
        values = cover.sample(np.full(4, 39.5), np.array([130.5, 131.5, 132.5, 129.5]))
        np.testing.assert_array_equal(values[:2], [0, 1])
        self.assertTrue(np.isnan(values[2:]).all())

    def test_gsi_decoder_handles_positive_negative_and_missing_heights(self):
        rgba = np.zeros((256, 256, 4), dtype=np.uint8)
        rgba[:, :, 3] = 255
        rgba[0, :3, :3] = [[2, 229, 104], [255, 255, 156], [128, 0, 0]]
        rgba[0, 3, 3] = 0
        buffer = io.BytesIO()
        Image.fromarray(rgba).save(buffer, format="PNG")
        heights = terrain.decode_elevation(buffer.getvalue())
        self.assertAlmostEqual(float(heights[0, 0]), 1898)
        self.assertEqual(heights[0, 1], -1)
        self.assertTrue(np.isnan(heights[0, 2:4]).all())

    def test_mercator_pixels_round_trip_and_land_mask_preserves_holes(self):
        px, py = terrain.world_pixels(140.811488055, 42.826659444, 9)
        x, y = int(px) // 256, int(py) // 256
        index = np.array([int(py) % 256 * 256 + int(px) % 256])
        lat, lon = terrain.pixel_coordinates(x, y, index, 9)
        self.assertLess(abs(lat[0] - 42.826659444), .002)
        self.assertLess(abs(lon[0] - 140.811488055), .002)
        outer = np.array([[2, 2], [20, 2], [20, 20], [2, 20], [2, 2]])
        hole = np.array([[8, 8], [14, 8], [14, 14], [8, 14], [8, 8]])
        island = np.array([[30, 30], [31, 30], [31, 31], [30, 31], [30, 30]])
        mask = terrain.land_alpha([[outer, hole], [island]], 0, 0)
        self.assertEqual(mask[4, 4], 255)
        self.assertEqual(mask[10, 10], 0)
        self.assertGreater(mask[30, 30], 0)
        self.assertEqual(mask[100, 100], 0)

    def test_terrain_tiles_recalculate_hourly_temperature_and_msm_snow_before_scoring(self):
        targets = np.array([dt.datetime(2026, 11, 26, h, tzinfo=surface.JST).timestamp() for h in range(8, 17)])
        rows = [{"latitude": 43., "west": 140., "step": 1., "count": 2},
                {"latitude": 42., "west": 140., "step": 1., "count": 2}]
        raw = {name: np.zeros((4, 9), dtype=np.float32) for name in jma_msm.FIELDS}
        raw["temperature_2m"][:] = 2.25
        raw["relative_humidity_2m"][:] = 80
        support = {name: np.zeros((4, 9), dtype=np.float32) for name in surface.FIELDS}
        support["visibility"][:] = 20000
        # Encode scores as greyscale in this fixture so pixel values expose the rating.
        palette = [[i, i, i, 255] for i in range(256)]
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            indices = np.array([100 * 256 + 100, 100 * 256 + 101], dtype=np.uint16)
            alpha = np.zeros((256, 256), dtype=np.uint8)
            alpha.reshape(-1)[indices] = 255
            path = root / "terrain.npz"
            np.savez(path, indices=indices, heights=np.array([314., 1898.]), alpha=alpha)
            latitude, longitude = terrain.pixel_coordinates(456, 188, indices.astype(np.int32), 9)
            step = longitude[1] - longitude[0]
            cover = SnowCover(dt.date(2026, 11, 25), np.array([[2, 4]], dtype=np.uint8),
                              from_origin(longitude[0] - step / 2, latitude[0] + step, step, 2 * step), "EPSG:4326")
            writer = terrain.TerrainSurface([(456, 188, path)], root / "surface", palette, cover)
            for date, rain in [("2026-11-26", 0), ("2026-11-27", .1)]:
                raw["precipitation"][:] = rain
                writer.write_day(date, raw, rows, np.full(4, 314.), targets, "jma_msm", (support, rows, np.full(4, 314.)))
            with Image.open(root / "surface/2026-11-26/9/456/188.png") as image:
                dry = np.array(image)
            with Image.open(root / "surface/2026-11-27/9/456/188.png") as image:
                wet = np.array(image)
            self.assertGreater(dry[100, 100, 0], dry[100, 101, 0])
            self.assertEqual(dry[100, 101, 0], 0)  # Existing snow, even without new snowfall.
            with Image.open(root / "surface/snow-allowed/2026-11-26/9/456/188.png") as image:
                allowed = np.array(image)
                self.assertGreater(allowed[100, 100, 0], allowed[100, 101, 0])
                self.assertGreater(allowed[100, 101, 0], 0)
            self.assertGreater(wet[100, 100, 0], 0)
            self.assertEqual(wet[100, 101, 0], 0)  # Snow only at the higher point.
            with Image.open(root / "surface/snow-allowed/2026-11-27/9/456/188.png") as image:
                self.assertGreater(np.array(image)[100, 101, 0], 0)
            with Image.open(root / "surface/factors/1/2026-11-27/9/456/188.png") as image:
                np.testing.assert_array_equal(np.array(image)[100, 100:102, 0], [100, 100])
            self.assertEqual(wet[100, 101, 3], 255)  # Score zero stays visible.
            self.assertEqual(wet[0, 0, 3], 0)  # Ocean stays transparent.
            metadata = writer.finish(["2026-11-26", "2026-11-27"])
            self.assertIn("5/28/11", metadata["tiles"])
            with Image.open(root / "surface/2026-11-26/5/28/11.png") as overview:
                self.assertEqual(overview.size, (256, 256))


if __name__ == "__main__":
    unittest.main()
